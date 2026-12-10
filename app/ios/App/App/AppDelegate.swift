import UIKit
import Capacitor
import WebKit

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    // 푸시: 애플이 준 기기 토큰을 Firebase 플러그인에 넘겨요 (@capacitor-firebase/messaging)
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any], fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        NotificationCenter.default.post(name: Notification.Name("didReceiveRemoteNotification"), object: completionHandler, userInfo: userInfo)
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

/// iOS 26의 웹 화면(WKWebView)에서는 CSS env(safe-area-inset-*)가 0으로 나올 때가 있어요.
/// 그래서 기기의 안전 영역(노치·홈 막대)을 --safe-area-inset-* CSS 변수로 직접 넣어 줘요.
/// 웹은 var(--safe-area-inset-top, env(safe-area-inset-top))처럼 이 값을 먼저 써요.
class MainViewController: CAPBridgeViewController {
    private var lastInsets: UIEdgeInsets?

    /// 화면 왼쪽 끝에서 오른쪽으로 밀면 이전 화면으로 돌아가요 (아이폰에는 뒤로 가기 버튼이 없어서).
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.allowsBackForwardNavigationGestures = true
        // 앱 안에 직접 만든 기능: 웹소설 듣기 (ListenPlugin.swift)
        bridge?.registerPluginInstance(ListenPlugin())
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        applySafeAreaInsets()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        applySafeAreaInsets()
    }

    private func applySafeAreaInsets() {
        guard let webView = webView else { return }
        let i = view.safeAreaInsets
        let js = """
        (function(){var s=document.documentElement.style;
        s.setProperty('--safe-area-inset-top','\(i.top)px');s.setProperty('--safe-area-inset-bottom','\(i.bottom)px');
        s.setProperty('--safe-area-inset-left','\(i.left)px');s.setProperty('--safe-area-inset-right','\(i.right)px');})();
        """
        // 다음에 여는 페이지에도 들어가게 문서 시작 때 실행되는 스크립트로 등록해요 (값이 바뀔 때만 하나 더해요)
        if lastInsets != i {
            lastInsets = i
            webView.configuration.userContentController.addUserScript(
                WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // 지금 열려 있는 페이지에도 바로 넣어요
        webView.evaluateJavaScript(js, completionHandler: nil)
    }
}
