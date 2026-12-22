import SwiftUI
import WebKit

struct WebViewContainer: UIViewRepresentable {
    static let appURL = URL(string: "\(AppSchemeHandler.scheme)://\(AppSchemeHandler.host)/index.html")!

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let coordinator = context.coordinator
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()

        let schemeHandler = AppSchemeHandler()
        config.setURLSchemeHandler(schemeHandler, forURLScheme: AppSchemeHandler.scheme)

        let controller = WKUserContentController()
        controller.addScriptMessageHandler(coordinator.bridge, contentWorld: .page, name: NativeBridge.messageName)
        controller.addUserScript(NativeBridge.userScript)
        config.userContentController = controller

        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = false

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = coordinator
        webView.uiDelegate = coordinator
        webView.allowsBackForwardNavigationGestures = false
        webView.isOpaque = false
        let bg = UIColor(red: 14.0 / 255.0, green: 14.0 / 255.0, blue: 18.0 / 255.0, alpha: 1)
        webView.backgroundColor = bg
        webView.scrollView.backgroundColor = bg
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.keyboardDismissMode = .interactive
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false

        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        coordinator.webView = webView
        coordinator.schemeHandler = schemeHandler
        coordinator.bridge.webView = webView

        webView.load(URLRequest(url: Self.appURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        weak var webView: WKWebView?
        var schemeHandler: AppSchemeHandler?
        let bridge = NativeBridge()

        // MARK: - WKNavigationDelegate

        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            let scheme = url.scheme?.lowercased() ?? ""
            let internalSchemes: Set<String> = [AppSchemeHandler.scheme, "about", "blob", "data", "javascript"]
            if internalSchemes.contains(scheme) {
                decisionHandler(.allow)
                return
            }
            DispatchQueue.main.async {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
            decisionHandler(.cancel)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.load(URLRequest(url: WebViewContainer.appURL))
        }

        // MARK: - WKUIDelegate

        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url {
                let scheme = url.scheme?.lowercased() ?? ""
                if scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel" {
                    DispatchQueue.main.async {
                        UIApplication.shared.open(url, options: [:], completionHandler: nil)
                    }
                }
            }
            return nil
        }

        func webView(_ webView: WKWebView,
                     runJavaScriptTextInputPanelWithPrompt prompt: String,
                     defaultText: String?,
                     initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping (String?) -> Void) {
            if prompt.hasPrefix(NativeBridge.promptPrefix) {
                let payload = String(prompt.dropFirst(NativeBridge.promptPrefix.count))
                completionHandler(NativeBridge.handleSync(payload: payload, webView: webView))
                return
            }
            completionHandler(nil)
        }

        func webView(_ webView: WKWebView,
                     runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping () -> Void) {
            DispatchQueue.main.async {
                guard let vc = NativeBridge.topViewController() else {
                    completionHandler()
                    return
                }
                let alert = UIAlertController(title: "南宫漫画", message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "好", style: .default, handler: { _ in
                    completionHandler()
                }))
                vc.present(alert, animated: true)
            }
        }

        func webView(_ webView: WKWebView,
                     runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping (Bool) -> Void) {
            DispatchQueue.main.async {
                guard let vc = NativeBridge.topViewController() else {
                    completionHandler(false)
                    return
                }
                let alert = UIAlertController(title: "南宫漫画", message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "取消", style: .cancel, handler: { _ in
                    completionHandler(false)
                }))
                alert.addAction(UIAlertAction(title: "确定", style: .default, handler: { _ in
                    completionHandler(true)
                }))
                vc.present(alert, animated: true)
            }
        }
    }
}
