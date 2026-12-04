package cn.hys.community.wxapi;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import cn.hys.community.R;
import com.tencent.mm.opensdk.modelbase.BaseReq;
import com.tencent.mm.opensdk.modelbase.BaseResp;
import com.tencent.mm.opensdk.openapi.IWXAPIEventHandler;
import com.tencent.mm.opensdk.openapi.WXAPIFactory;

public class WXPayEntryActivity extends Activity implements IWXAPIEventHandler {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        handle(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handle(intent);
    }

    private void handle(Intent intent) {
        String appId = getString(R.string.wechat_open_app_id);
        if (appId.isEmpty() || !WXAPIFactory.createWXAPI(this, appId, true).handleIntent(intent, this)) {
            finish();
        }
    }

    @Override
    public void onReq(BaseReq request) {
        finish();
    }

    @Override
    public void onResp(BaseResp response) {
        // The resident UI checks the server when it becomes active again.
        finish();
    }
}
