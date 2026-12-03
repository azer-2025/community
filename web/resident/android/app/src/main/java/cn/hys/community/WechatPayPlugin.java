package cn.hys.community;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.tencent.mm.opensdk.modelpay.PayReq;
import com.tencent.mm.opensdk.openapi.WXAPIFactory;

@CapacitorPlugin(name = "WechatPay")
public class WechatPayPlugin extends Plugin {
    @PluginMethod
    public void launch(PluginCall call) {
        String appId = getContext().getString(R.string.wechat_open_app_id);
        if (appId.isEmpty() || !appId.equals(call.getString("appId"))) {
            call.reject("当前 App 尚未配置微信支付");
            return;
        }
        PayReq request = new PayReq();
        request.appId = appId;
        request.partnerId = call.getString("partnerId");
        request.prepayId = call.getString("prepayId");
        request.packageValue = "Sign=WXPay";
        request.nonceStr = call.getString("nonceStr");
        request.timeStamp = call.getString("timeStamp");
        request.sign = call.getString("sign");
        if (!request.checkArgs()) {
            call.reject("微信支付参数无效");
            return;
        }

        getActivity().runOnUiThread(() -> {
            var api = WXAPIFactory.createWXAPI(getContext(), appId, true);
            if (!api.isWXAppInstalled()) {
                call.reject("请先安装或更新微信");
            } else if (api.registerApp(appId) && api.sendReq(request)) {
                call.resolve();
            } else {
                call.reject("无法打开微信支付");
            }
        });
    }
}
