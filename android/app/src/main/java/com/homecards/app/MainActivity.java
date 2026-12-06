package com.homecards.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Capacitor 要求在 super.onCreate 之前注册自定义插件
        registerPlugin(VaultPlugin.class);
        super.onCreate(savedInstanceState);

        // 单词卡正面要自动朗读：WebView 默认要求"有用户手势"才允许 play()，
        // 换卡时的自动播放没有手势 → 被静默拒绝（手动点喇叭却正常）。关掉这个限制。
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
            }
        } catch (Exception ignored) {
        }

        // Android 11+ 写公共存储需要「所有文件访问权限」；未授权时引导用户开启一次
        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            try {
                Intent i = new Intent(
                        Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:" + getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignored) {
            }
        }
    }
}
