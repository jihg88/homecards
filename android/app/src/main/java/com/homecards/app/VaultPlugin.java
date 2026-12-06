package com.homecards.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Android 真实文件夹存储：把知识库写到公共存储 HomeCards/vault，
 * 这样 Syncthing-Fork 才能与电脑端 D:\homeCard\vault 互相同步。
 * 前端通过 window.homeCardsAPI 调用，接口与 Electron 桥接一致。
 */
@CapacitorPlugin(name = "Vault")
public class VaultPlugin extends Plugin {

    private File root() {
        return new File(Environment.getExternalStorageDirectory(), "HomeCards/vault");
    }

    private File file(String path) {
        File f = new File(path);
        return f.isAbsolute() ? f : new File(root(), path);
    }

    /**
     * 在资源目录放 .nomedia，阻止系统相册/媒体库把卡片图片（webp/png）当成照片索引，
     * 否则用户相册会被知识库图片塞满。Syncthing 会把这个空文件一起同步，无副作用。
     */
    private void ensureNoMedia() {
        try {
            File assets = new File(root(), "assets");
            if (!assets.exists()) assets.mkdirs();
            File mark = new File(assets, ".nomedia");
            if (!mark.exists()) mark.createNewFile();
        } catch (Exception ignored) {
        }
    }

    private boolean check(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            call.reject("需要「所有文件访问权限」：请在系统设置里为 HomeCards 开启，然后完全退出并重新打开应用");
            return false;
        }
        return true;
    }

    private byte[] bytes(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private void mkdirs(File f) {
        File p = f.getParentFile();
        if (p != null) p.mkdirs();
    }

    private void del(File f) {
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) del(k);
        }
        f.delete();
    }

    /** Syncthing-Fork 的几种包名（F-Droid / Play / 旧版官方） */
    private static final String[] SYNCTHING_PACKAGES = {
            "com.github.catfriend1.syncthingfork",
            "com.github.catfriend1.syncthingandroid",
            "com.nutomic.syncthingandroid",
    };

    /**
     * 唤起 Syncthing-Fork。系统不允许 App 在后台拉起别人的前台服务（Android 8+ 后台限制、
     * Android 12+ 前台服务启动限制），所以这里只能打开它的界面，由系统把服务带起来。
     */
    @PluginMethod
    public void launchSyncthing(PluginCall call) {
        try {
            for (String pkg : SYNCTHING_PACKAGES) {
                Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
                if (i == null) continue;
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                JSObject o = new JSObject();
                o.put("launched", true);
                o.put("packageName", pkg);
                call.resolve(o);
                return;
            }
            JSObject o = new JSObject();
            o.put("launched", false);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("唤起失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void isSyncthingInstalled(PluginCall call) {
        boolean found = false;
        for (String pkg : SYNCTHING_PACKAGES) {
            try {
                getContext().getPackageManager().getPackageInfo(pkg, 0);
                found = true;
                break;
            } catch (Exception ignored) {
            }
        }
        JSObject o = new JSObject();
        o.put("installed", found);
        call.resolve(o);
    }

    @PluginMethod
    public void selectVault(PluginCall call) {
        if (!check(call)) return;
        File r = root();
        if (!r.exists() && !r.mkdirs()) {
            call.reject("无法创建目录: " + r.getAbsolutePath());
            return;
        }
        JSObject o = new JSObject();
        o.put("path", r.getAbsolutePath());
        ensureNoMedia();
        call.resolve(o);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent i = new Intent(
                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开设置: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getVaultPath(PluginCall call) {
        JSObject o = new JSObject();
        o.put("path", root().getAbsolutePath());
        ensureNoMedia();
        call.resolve(o);
    }

    @PluginMethod
    public void setVaultPath(PluginCall call) {
        // 手机端固定使用公共目录，不提供自定义路径
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        if (!check(call)) return;
        String dir = call.getString("dir");
        if (dir == null) { call.reject("缺少 dir"); return; }
        String[] names = file(dir).list();
        JSONArray arr = new JSONArray();
        if (names != null) {
            Arrays.sort(names);
            for (String n : names) arr.put(n);
        }
        JSObject o = new JSObject();
        o.put("items", arr);
        call.resolve(o);
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path");
        if (p == null) { call.reject("缺少 path"); return; }
        try {
            File f = file(p);
            if (!f.exists()) { call.reject("文件不存在: " + p); return; }
            JSObject o = new JSObject();
            o.put("value", new String(bytes(f), StandardCharsets.UTF_8));
            call.resolve(o);
        } catch (Exception e) {
            call.reject("读取失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void write(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path"), data = call.getString("data");
        if (p == null || data == null) { call.reject("缺少 path/data"); return; }
        try {
            File f = file(p);
            mkdirs(f);
            try (FileOutputStream out = new FileOutputStream(f, false)) {
                out.write(data.getBytes(StandardCharsets.UTF_8));
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("写入失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void append(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path"), line = call.getString("line");
        if (p == null || line == null) { call.reject("缺少 path/line"); return; }
        try {
            File f = file(p);
            mkdirs(f);
            String old = f.exists() ? new String(bytes(f), StandardCharsets.UTF_8) : "";
            String sep = (!old.isEmpty() && !old.endsWith("\n")) ? "\n" : "";
            try (FileOutputStream out = new FileOutputStream(f, false)) {
                out.write((old + sep + line + "\n").getBytes(StandardCharsets.UTF_8));
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("追加失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void exists(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path");
        JSObject o = new JSObject();
        o.put("exists", p != null && file(p).exists());
        call.resolve(o);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path");
        if (p == null) { call.reject("缺少 path"); return; }
        del(file(p));
        call.resolve();
    }

    @PluginMethod
    public void readBinary(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path");
        if (p == null) { call.reject("缺少 path"); return; }
        try {
            File f = file(p);
            if (!f.exists()) { call.reject("文件不存在: " + p); return; }
            JSObject o = new JSObject();
            o.put("value", Base64.encodeToString(bytes(f), Base64.DEFAULT));
            call.resolve(o);
        } catch (Exception e) {
            call.reject("读取失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void writeBinary(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path"), b64 = call.getString("base64");
        if (p == null || b64 == null) { call.reject("缺少 path/base64"); return; }
        try {
            File f = file(p);
            mkdirs(f);
            try (FileOutputStream out = new FileOutputStream(f, false)) {
                out.write(Base64.decode(b64, Base64.DEFAULT));
            }
            if (p.startsWith("assets/")) ensureNoMedia();
            call.resolve();
        } catch (Exception e) {
            call.reject("写入失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void readMany(PluginCall call) {
        if (!check(call)) return;
        JSArray paths = call.getArray("paths");
        JSObject out = new JSObject();
        try {
            if (paths != null) {
                for (Object o : paths.toList()) {
                    if (o == null) continue;
                    String p = String.valueOf(o);
                    try {
                        File f = file(p);
                        if (f.isFile()) out.put(p, new String(bytes(f), StandardCharsets.UTF_8));
                    } catch (Exception ignored) {
                        // 单个文件坏掉不影响整批
                    }
                }
            }
            JSObject res = new JSObject();
            res.put("files", out);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("批量读取失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openFolder(PluginCall call) {
        call.resolve();
    }
}
