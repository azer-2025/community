import UIKit
import Capacitor
import WechatOpenSDK

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = ResidentBridgeViewController()
        window?.makeKeyAndVisible()
        for context in connectionOptions.urlContexts { _ = ResidentWechat.open(context.url) }
        for activity in connectionOptions.userActivities { _ = ResidentWechat.open(activity) }

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts { _ = ResidentWechat.open(context.url) }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ResidentWechat.open(userActivity)
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

final class ResidentBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WechatPayPlugin())
    }
}

final class ResidentWechat: NSObject, WXApiDelegate {
    static let shared = ResidentWechat()
    static let appId = Bundle.main.object(forInfoDictionaryKey: "WechatOpenAppID") as? String ?? ""
    static let link = Bundle.main.object(forInfoDictionaryKey: "WechatOpenUniversalLink") as? String ?? ""

    static func register() -> Bool {
        guard !appId.isEmpty, let url = URL(string: link), url.scheme == "https", url.host != nil else { return false }
        return WXApi.registerApp(appId, universalLink: link)
    }

    static func open(_ url: URL) -> Bool {
        guard url.scheme == appId, register() else { return false }
        return WXApi.handleOpen(url, delegate: shared)
    }

    static func open(_ activity: NSUserActivity) -> Bool {
        guard let url = activity.webpageURL, url.absoluteString.hasPrefix(link), register() else { return false }
        return WXApi.handleOpenUniversalLink(activity, delegate: shared)
    }

    func onReq(_ req: BaseReq) {}
    func onResp(_ resp: BaseResp) {}
}

@objc(WechatPayPlugin)
final class WechatPayPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "WechatPayPlugin"
    let jsName = "WechatPay"
    let pluginMethods = [CAPPluginMethod(name: "launch", returnType: CAPPluginReturnPromise)]

    @objc func launch(_ call: CAPPluginCall) {
        guard call.getString("appId") == ResidentWechat.appId,
              let partner = call.getString("partnerId"), !partner.isEmpty,
              let prepay = call.getString("prepayId"), !prepay.isEmpty,
              let nonce = call.getString("nonceStr"), !nonce.isEmpty,
              let stamp = call.getString("timeStamp"), let timestamp = UInt32(stamp),
              let signature = call.getString("sign"), !signature.isEmpty else {
            call.reject("微信支付参数无效")
            return
        }
        DispatchQueue.main.async {
            guard ResidentWechat.register() else {
                call.reject("当前 App 尚未配置微信支付")
                return
            }
            guard WXApi.isWXAppInstalled() else {
                call.reject("请先安装或更新微信")
                return
            }
            let request = PayReq()
            request.partnerId = partner
            request.prepayId = prepay
            request.package = "Sign=WXPay"
            request.nonceStr = nonce
            request.timeStamp = timestamp
            request.sign = signature
            WXApi.send(request, completion: { accepted in
                if accepted { call.resolve() } else { call.reject("无法打开微信支付") }
            })
        }
    }
}
