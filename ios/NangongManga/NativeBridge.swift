import Foundation
import UIKit
import WebKit
import AudioToolbox

/// iOS 壳的原生桥：向页面注入 window.Native，实现 isNative / getInfo / saveFile / saveFileAsync 等。
/// - 同步调用走 window.prompt + WKUIDelegate 拦截（返回字符串，行为与 Android 的 JavascriptInterface 一致）
/// - 保存文件走 WKScriptMessageHandlerWithReply + 分块写入，避免超大 base64 单条消息
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let messageName = "ngNative"
    static let promptPrefix = "__NGNATIVE__"

    weak var webView: WKWebView?

    private let ioQueue = DispatchQueue(label: "com.nangong.manga.bridge.io")
    private var sessions: [String: FileHandle] = [:]
    private var sessionURLs: [String: URL] = [:]

    static let bridgeJS: String = #"""
    (function () {
      if (window.Native) return;
      function ngSync(cmd, payload) {
        var args = payload || {};
        args.cmd = cmd;
        var res = window.prompt('__NGNATIVE__' + JSON.stringify(args));
        return res === null || res === undefined ? '' : res;
      }
      function ngPost(payload) {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ngNative) {
          return window.webkit.messageHandlers.ngNative.postMessage(payload);
        }
        return Promise.reject(new Error('native bridge unavailable'));
      }
      window.Native = {
        origin: 'ngapp://localhost',
        isNative: function () { return true; },
        getInfo: function () { return ngSync('getInfo', {}); },
        toast: function (msg) { ngSync('toast', { msg: String(msg == null ? '' : msg) }); },
        openUrl: function (url) { ngSync('openUrl', { url: String(url || '') }); },
        shareText: function (text) { ngSync('shareText', { text: String(text == null ? '' : text) }); },
        vibrate: function (ms) { ngSync('vibrate', { ms: Number(ms) || 0 }); },
        openExportFolder: function () { return ngSync('openExportFolder', {}); },
        saveStart: async function (name, mime) {
          return await ngPost({ cmd: 'saveStart', name: String(name || 'file.bin'), mime: String(mime || '') });
        },
        saveChunk: async function (session, base64) {
          return await ngPost({ cmd: 'saveChunk', session: String(session || ''), data: String(base64 || '') });
        },
        saveFinish: async function (session) {
          return await ngPost({ cmd: 'saveFinish', session: String(session || '') });
        },
        saveAbort: async function (session) {
          return await ngPost({ cmd: 'saveAbort', session: String(session || '') });
        },
        saveFile: function (name, base64, mime) {
          return ngSync('saveFile', {
            name: String(name || 'file.bin'),
            base64: String(base64 || ''),
            mime: String(mime || '')
          });
        },
        saveFileAsync: async function (name, base64, mime) {
          var fileName = String(name || 'file.bin');
          var data = String(base64 || '');
          var mimeType = String(mime || '');
          try {
            var startRaw = await ngPost({ cmd: 'saveStart', name: fileName, mime: mimeType });
            var start = JSON.parse(startRaw || '{}');
            if (!start.ok) return JSON.stringify({ ok: false, error: start.error || '创建文件失败' });
            var sid = start.session;
            var chunkSize = 240000;
            for (var i = 0; i < data.length; i += chunkSize) {
              var part = data.slice(i, i + chunkSize);
              var chunkRaw = await ngPost({ cmd: 'saveChunk', session: sid, data: part });
              var chunk = JSON.parse(chunkRaw || '{}');
              if (!chunk.ok) {
                try { await ngPost({ cmd: 'saveAbort', session: sid }); } catch (e) {}
                return JSON.stringify({ ok: false, error: chunk.error || '写入文件失败' });
              }
            }
            return await ngPost({ cmd: 'saveFinish', session: sid });
          } catch (e) {
            return JSON.stringify({ ok: false, error: String((e && e.message) || e) });
          }
        }
      };
    })();
    """#

    static let userScript = WKUserScript(source: bridgeJS,
                                         injectionTime: .atDocumentStart,
                                         forMainFrameOnly: true)

    // MARK: - WKScriptMessageHandlerWithReply (async save session)

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            replyHandler(NativeBridge.jsonString(["ok": false, "error": "bad request"]), nil)
            return
        }

        switch cmd {
        case "saveStart":
            let name = (body["name"] as? String) ?? "file.bin"
            let mime = (body["mime"] as? String) ?? ""
            ioQueue.async { [weak self] in
                let result: [String: Any]
                if let self = self {
                    result = self.startSession(name: name, mime: mime)
                } else {
                    result = ["ok": false, "error": "bridge gone"]
                }
                DispatchQueue.main.async { replyHandler(NativeBridge.jsonString(result), nil) }
            }
        case "saveChunk":
            let sid = (body["session"] as? String) ?? ""
            let chunk = (body["data"] as? String) ?? ""
            ioQueue.async { [weak self] in
                let result: [String: Any]
                if let self = self {
                    result = self.appendChunk(sid: sid, base64: chunk)
                } else {
                    result = ["ok": false, "error": "bridge gone"]
                }
                DispatchQueue.main.async { replyHandler(NativeBridge.jsonString(result), nil) }
            }
        case "saveFinish":
            let sid = (body["session"] as? String) ?? ""
            ioQueue.async { [weak self] in
                let result: [String: Any]
                if let self = self {
                    result = self.finishSession(sid: sid)
                } else {
                    result = ["ok": false, "error": "bridge gone"]
                }
                DispatchQueue.main.async { replyHandler(NativeBridge.jsonString(result), nil) }
            }
        case "saveAbort":
            let sid = (body["session"] as? String) ?? ""
            ioQueue.async { [weak self] in
                self?.abortSession(sid: sid)
                DispatchQueue.main.async { replyHandler(NativeBridge.jsonString(["ok": true]), nil) }
            }
        default:
            replyHandler(NativeBridge.jsonString(["ok": false, "error": "unknown command"]), nil)
        }
    }

    // MARK: - 同步命令（由 WKUIDelegate 的 prompt 拦截调用）

    static func handleSync(payload: String, webView: WKWebView?) -> String {
        guard let data = payload.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let cmd = obj["cmd"] as? String else {
            return ""
        }

        switch cmd {
        case "getInfo":
            let info: [String: Any] = [
                "native": true,
                "platform": "ios",
                "model": UIDevice.current.model,
                "systemVersion": UIDevice.current.systemVersion,
                "version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.1.6"
            ]
            return jsonString(info)

        case "toast":
            // 页面自身已有 toast，这里不重复弹系统提示
            return ""

        case "openUrl":
            guard let raw = obj["url"] as? String, let url = URL(string: raw) else { return "" }
            if let scheme = url.scheme?.lowercased(),
               ["http", "https", "mailto", "tel"].contains(scheme) {
                DispatchQueue.main.async {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
            }
            return ""

        case "shareText":
            let text = (obj["text"] as? String) ?? ""
            DispatchQueue.main.async {
                guard let vc = topViewController() else { return }
                let activity = UIActivityViewController(activityItems: [text], applicationActivities: nil)
                if let pop = activity.popoverPresentationController {
                    pop.sourceView = vc.view
                    pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.midY, width: 1, height: 1)
                }
                vc.present(activity, animated: true)
            }
            return ""

        case "vibrate":
            let ms: Double
            if let v = obj["ms"] as? Double {
                ms = v
            } else if let v = obj["ms"] as? Int {
                ms = Double(v)
            } else {
                ms = 0
            }
            if ms > 0 {
                DispatchQueue.main.async {
                    AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
                }
            }
            return ""

        case "openExportFolder":
            // 打开系统「文件」App；应用自身的 Documents 在「我的 iPhone > 南宫漫画」里可见
            guard let url = URL(string: "shareddocuments://") else {
                return jsonString(["ok": false, "error": "folder link unavailable"])
            }
            if UIApplication.shared.canOpenURL(url) {
                DispatchQueue.main.async {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
                return jsonString(["ok": true])
            }
            return jsonString(["ok": false, "error": "系统「文件」App 不支持该跳转"])

        case "saveFile":
            let name = (obj["name"] as? String) ?? "file.bin"
            let base64 = (obj["base64"] as? String) ?? ""
            return jsonString(saveFileSync(name: name, base64: base64))

        default:
            return ""
        }
    }

    // MARK: - 文件保存（Documents/Downloads，Files 可见）

    private func startSession(name: String, mime: String) -> [String: Any] {
        let safe = NativeBridge.sanitizeName(name)
        let url = NativeBridge.uniqueURL(in: NativeBridge.downloadsDirectory(), name: safe)
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
            return ["ok": false, "error": "create file failed"]
        }
        do {
            let handle = try FileHandle(forWritingTo: url)
            let sid = UUID().uuidString
            sessions[sid] = handle
            sessionURLs[sid] = url
            return ["ok": true, "session": sid]
        } catch {
            try? FileManager.default.removeItem(at: url)
            return ["ok": false, "error": error.localizedDescription]
        }
    }

    private func appendChunk(sid: String, base64: String) -> [String: Any] {
        guard let handle = sessions[sid] else {
            return ["ok": false, "error": "session not found"]
        }
        guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
            return ["ok": false, "error": "invalid base64"]
        }
        do {
            try handle.write(contentsOf: data)
            return ["ok": true]
        } catch {
            return ["ok": false, "error": error.localizedDescription]
        }
    }

    private func finishSession(sid: String) -> [String: Any] {
        guard let handle = sessions.removeValue(forKey: sid),
              let url = sessionURLs.removeValue(forKey: sid) else {
            return ["ok": false, "error": "session not found"]
        }
        do {
            try handle.close()
            return ["ok": true, "path": url.path]
        } catch {
            return ["ok": false, "error": error.localizedDescription]
        }
    }

    private func abortSession(sid: String) {
        guard let handle = sessions.removeValue(forKey: sid),
              let url = sessionURLs.removeValue(forKey: sid) else { return }
        try? handle.close()
        try? FileManager.default.removeItem(at: url)
    }

    private static func saveFileSync(name: String, base64: String) -> [String: Any] {
        let safe = sanitizeName(name)
        let bytes = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) ?? Data()
        let url = uniqueURL(in: downloadsDirectory(), name: safe)
        do {
            try bytes.write(to: url, options: .atomic)
            return ["ok": true, "path": url.path]
        } catch {
            return ["ok": false, "error": error.localizedDescription]
        }
    }

    static func downloadsDirectory() -> URL {
        let fm = FileManager.default
        let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first ?? fm.temporaryDirectory
        let dir = docs.appendingPathComponent("Downloads", isDirectory: true)
        if !fm.fileExists(atPath: dir.path) {
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    static func sanitizeName(_ raw: String) -> String {
        var name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let bad = CharacterSet(charactersIn: "\\/:*?\"<>|")
        name = name.components(separatedBy: bad).joined(separator: "_")
        name = name.components(separatedBy: CharacterSet.controlCharacters).joined(separator: "_")
        if name.isEmpty || name == "." || name == ".." {
            name = "file.bin"
        }
        return name
    }

    static func uniqueURL(in dir: URL, name: String) -> URL {
        let fm = FileManager.default
        let candidate = dir.appendingPathComponent(name)
        if !fm.fileExists(atPath: candidate.path) { return candidate }
        let ns = name as NSString
        let ext = ns.pathExtension
        let base = ns.deletingPathExtension
        var i = 1
        while true {
            let next = ext.isEmpty ? "\(base) (\(i))" : "\(base) (\(i)).\(ext)"
            let url = dir.appendingPathComponent(next)
            if !fm.fileExists(atPath: url.path) { return url }
            i += 1
        }
    }

    static func jsonString(_ obj: [String: Any]) -> String {
        if let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
           let s = String(data: data, encoding: .utf8) {
            return s
        }
        return "{\"ok\":false,\"error\":\"json encode failed\"}"
    }

    static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let active = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        var top = active?.windows.first(where: { $0.isKeyWindow })?.rootViewController
            ?? active?.windows.first?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }
}
