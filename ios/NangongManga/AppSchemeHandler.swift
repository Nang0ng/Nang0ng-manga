import Foundation
import WebKit

/// WKWebView 自定义 scheme 处理器：
/// - ngapp://localhost/<path>   读取 App Bundle 内的 www 静态资源
/// - ngapp://localhost/__proxy  用 URLSession 转发远程请求（对应 Android 的 HttpURLConnection 代理）
/// - ngapp://localhost/__ping   原生壳探活
final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "ngapp"
    static let host = "localhost"
    static let userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"

    private let wwwRoot: URL?
    private let session: URLSession
    private var active: [ObjectIdentifier: URLSessionTask] = [:]
    private var stopped: Set<ObjectIdentifier> = []

    override init() {
        self.wwwRoot = Bundle.main.url(forResource: "www", withExtension: nil)
        let cfg = URLSessionConfiguration.default
        cfg.httpCookieStorage = HTTPCookieStorage.shared
        cfg.httpShouldSetCookies = true
        cfg.urlCache = URLCache(memoryCapacity: 64 * 1024 * 1024,
                                diskCapacity: 512 * 1024 * 1024,
                                diskPath: "ngapp-proxy")
        cfg.requestCachePolicy = .useProtocolCachePolicy
        cfg.timeoutIntervalForRequest = 40
        cfg.timeoutIntervalForResource = 180
        self.session = URLSession(configuration: cfg)
        super.init()
    }

    // MARK: - WKURLSchemeHandler

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        if Thread.isMainThread {
            handleStart(urlSchemeTask)
        } else {
            DispatchQueue.main.async { [weak self] in
                self?.handleStart(urlSchemeTask)
            }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        let key = ObjectIdentifier(urlSchemeTask as AnyObject)
        let work = { [weak self] in
            guard let self = self else { return }
            self.stopped.insert(key)
            if let task = self.active.removeValue(forKey: key) {
                task.cancel()
            }
        }
        if Thread.isMainThread {
            work()
        } else {
            DispatchQueue.main.async(execute: work)
        }
    }

    // MARK: - 路由

    private func handleStart(_ task: WKURLSchemeTask) {
        let key = ObjectIdentifier(task as AnyObject)
        if stopped.remove(key) != nil {
            // 在开始处理前就被 WebKit 取消
            return
        }
        guard let url = task.request.url else {
            fail(task, 400, "bad request")
            return
        }
        guard let host = url.host?.lowercased(), host == Self.host else {
            fail(task, 404, "not found")
            return
        }
        let path = url.path.isEmpty ? "/" : url.path

        if path == "/__ping" {
            let body = Data("{\"native\":true,\"platform\":\"ios\"}".utf8)
            respond(task, url: url, status: 200,
                    headers: ["Content-Type": "application/json; charset=utf-8"], body: body)
            return
        }
        if path == "/__proxy" {
            startProxy(task, url: url, key: key)
            return
        }
        if path.hasPrefix("/__") {
            fail(task, 404, "not found")
            return
        }
        serveLocal(task, url: url, path: path)
    }

    // MARK: - 本地静态资源

    private func serveLocal(_ task: WKURLSchemeTask, url: URL, path: String) {
        guard let root = wwwRoot else {
            fail(task, 404, "bundle www missing")
            return
        }
        var relative = path
        if relative.hasPrefix("/") { relative.removeFirst() }
        if relative.isEmpty || relative.hasSuffix("/") { relative += "index.html" }

        let standardRoot = root.standardizedFileURL
        let rootPath = standardRoot.path
        let target = standardRoot.appendingPathComponent(relative).standardizedFileURL
        guard target.path == rootPath || target.path.hasPrefix(rootPath + "/") else {
            fail(task, 403, "forbidden")
            return
        }

        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: target.path, isDirectory: &isDir) else {
            fail(task, 404, "not found")
            return
        }
        let fileURL = isDir.boolValue ? target.appendingPathComponent("index.html") : target
        guard let data = try? Data(contentsOf: fileURL) else {
            fail(task, 404, "not found")
            return
        }

        let (mime, charset) = Self.mimeType(for: fileURL.pathExtension)
        let contentType = charset == nil ? mime : "\(mime); charset=\(charset!)"
        respond(task, url: url, status: 200,
                headers: ["Content-Type": contentType, "Cache-Control": "no-cache"],
                body: data)
    }

    // MARK: - 远程代理

    private func startProxy(_ task: WKURLSchemeTask, url: URL, key: ObjectIdentifier) {
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let items = comps.queryItems else {
            fail(task, 400, "bad proxy request")
            return
        }
        func param(_ name: String) -> String? {
            items.first(where: { $0.name == name })?.value
        }
        guard let targetString = param("u"),
              let targetURL = URL(string: targetString),
              let targetScheme = targetURL.scheme?.lowercased(),
              targetScheme == "http" || targetScheme == "https" else {
            fail(task, 400, "bad url")
            return
        }

        var request = URLRequest(url: targetURL)
        request.httpMethod = (param("m")?.uppercased() == "POST") ? "POST" : "GET"
        request.timeoutInterval = 40
        request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("zh-CN,zh;q=0.9,zh-TW;q=0.8", forHTTPHeaderField: "Accept-Language")
        request.setValue("*/*", forHTTPHeaderField: "Accept")

        if let hjson = param("h"), let hdata = hjson.data(using: .utf8),
           let headers = (try? JSONSerialization.jsonObject(with: hdata)) as? [String: Any] {
            let blocked: Set<String> = ["user-agent", "accept-encoding", "host", "content-length", "connection"]
            for (k, v) in headers {
                if blocked.contains(k.lowercased()) { continue }
                request.setValue(String(describing: v), forHTTPHeaderField: k)
            }
        }

        if request.httpMethod == "POST" {
            if let b64 = param("b") {
                request.httpBody = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) ?? Data()
            } else {
                request.httpBody = Data()
            }
        }

        if let range = task.request.value(forHTTPHeaderField: "Range") {
            request.setValue(range, forHTTPHeaderField: "Range")
        }

        let dataTask = session.dataTask(with: request) { [weak self] data, response, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                defer { self.cleanup(key) }
                if self.stopped.contains(key) { return }

                if let error = error {
                    let ns = error as NSError
                    if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
                    self.fail(task, 502, "[proxy] \(error.localizedDescription)")
                    return
                }
                guard let http = response as? HTTPURLResponse else {
                    self.fail(task, 502, "[proxy] no response")
                    return
                }

                let body = data ?? Data()
                var headers: [String: String] = [
                    "Access-Control-Allow-Origin": "*"
                ]
                let passHeaders = [
                    "Content-Type", "Cache-Control", "Content-Disposition",
                    "Content-Range", "Accept-Ranges", "ETag", "Expires", "Last-Modified"
                ]
                for name in passHeaders {
                    if let value = http.value(forHTTPHeaderField: name) {
                        headers[name] = value
                    }
                }
                self.respond(task, url: url, status: http.statusCode, headers: headers, body: body)
            }
        }
        active[key] = dataTask
        dataTask.resume()
    }

    private func cleanup(_ key: ObjectIdentifier) {
        if let task = active.removeValue(forKey: key) {
            task.cancel()
        }
        stopped.remove(key)
    }

    // MARK: - 响应

    private func respond(_ task: WKURLSchemeTask, url: URL, status: Int, headers: [String: String], body: Data) {
        var finalHeaders = headers
        finalHeaders["Access-Control-Allow-Origin"] = "*"
        let isNoBody = (status == 204 || status == 205 || status == 304)
        if !isNoBody {
            finalHeaders["Content-Length"] = String(body.count)
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: finalHeaders)
            ?? URLResponse(url: url,
                           mimeType: headers["Content-Type"] ?? "application/octet-stream",
                           expectedContentLength: body.count,
                           textEncodingName: nil)
        task.didReceive(response)
        if !isNoBody && !body.isEmpty {
            task.didReceive(body)
        }
        task.didFinish()
    }

    private func fail(_ task: WKURLSchemeTask, _ status: Int, _ message: String) {
        let url = task.request.url ?? URL(string: "\(Self.scheme)://\(Self.host)/")!
        respond(task, url: url, status: status,
                headers: ["Content-Type": "text/plain; charset=utf-8"],
                body: Data(message.utf8))
    }

    private static func mimeType(for ext: String) -> (String, String?) {
        switch ext.lowercased() {
        case "html", "htm": return ("text/html", "utf-8")
        case "js", "mjs": return ("application/javascript", "utf-8")
        case "css": return ("text/css", "utf-8")
        case "json": return ("application/json", "utf-8")
        case "svg": return ("image/svg+xml", "utf-8")
        case "png": return ("image/png", nil)
        case "jpg", "jpeg": return ("image/jpeg", nil)
        case "webp": return ("image/webp", nil)
        case "gif": return ("image/gif", nil)
        case "ico": return ("image/x-icon", nil)
        case "woff2": return ("font/woff2", nil)
        case "woff": return ("font/woff", nil)
        case "ttf": return ("font/ttf", nil)
        case "txt": return ("text/plain", "utf-8")
        default: return ("application/octet-stream", nil)
        }
    }
}
