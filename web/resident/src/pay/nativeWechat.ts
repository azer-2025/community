import { Capacitor, registerPlugin } from '@capacitor/core';
import type { WechatAppParams } from './api';

const wechat = registerPlugin<{ launch(params: WechatAppParams): Promise<void> }>('WechatPay');

export const hasWechatPay = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('WechatPay');

export const launchWechatPay = (params: WechatAppParams) => wechat.launch(params);
