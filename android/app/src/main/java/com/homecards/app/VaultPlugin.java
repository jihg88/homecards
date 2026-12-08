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
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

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

    /**
     * 原子写：同目录写临时文件 → rename 覆盖。
     * 直接 new FileOutputStream(f, false) 会先截断，Syncthing 的扫描可能正好卡在这个中间状态，
     * 把半截 JSON 推给其他设备；那边读不出来，卡片就"消失"了。
     */
    private void writeAtomic(File f, byte[] data) throws Exception {
        mkdirs(f);
        File tmp = new File(f.getParentFile(), f.getName() + ".tmp-" + android.os.Process.myPid());
        try (FileOutputStream out = new FileOutputStream(tmp, false)) {
            out.write(data);
            out.getFD().sync();
        }
        if (!tmp.renameTo(f)) {
            // 个别文件系统 rename 不能覆盖，退化成删除后重命名
            f.delete();
            if (!tmp.renameTo(f)) {
                tmp.delete();
                throw new java.io.IOException("重命名失败: " + f.getAbsolutePath());
            }
        }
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

    /** 用系统浏览器打开一个链接（用于「去下载 Syncthing-Fork」这类引导） */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("缺少 url");
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("打开链接失败: " + e.getMessage());
        }
    }

    /**
     * 安装内置的 Syncthing-Fork 安装包（打包在 APK 的 assets/syncthing-fork.apk 里）。
     * 国内大部分网络连不上 F-Droid / GitHub，手机端自己上网下载经常失败，所以直接内置一份。
     */
    @PluginMethod
    public void installSyncApp(PluginCall call) {
        JSObject o = new JSObject();
        try {
            android.content.Context ctx = getContext();
            for (String pkg : SYNCTHING_PACKAGES) {
                try {
                    ctx.getPackageManager().getPackageInfo(pkg, 0);
                    o.put("installed", true);
                    o.put("needsPermission", false);
                    call.resolve(o);
                    return;
                } catch (Exception ignored) {
                }
            }

            // Android 8+ 需要「安装未知应用」授权，否则安装器会被系统拒绝
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
                try {
                    Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
                    s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(s);
                } catch (Exception ignored) {
                }
                o.put("installed", false);
                o.put("needsPermission", true);
                call.resolve(o);
                return;
            }

            File out = new File(ctx.getCacheDir(), "syncthing-fork.apk");
            java.io.InputStream in = ctx.getAssets().open("syncthing-fork.apk");
            FileOutputStream fos = new FileOutputStream(out);
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
            fos.close();
            in.close();

            Uri uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", out);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);

            o.put("installed", false);
            o.put("needsPermission", false);
            o.put("launched", true);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("安装同步组件失败: " + e.getMessage());
        }
    }

    /**
     * 访问本机 Syncthing 的 REST 接口（原始 HTTP，不经过 WebView）。
     * 必须放在原生层的原因有两个：
     * 1) Syncthing 不返回 CORS 头，页面(https://localhost) fetch 会被浏览器拦掉；
     * 2) Syncthing-Fork 默认开启「Web GUI 使用 HTTPS」，HTTP 请求会被 307 重定向到 https://127.0.0.1:8384，
     *    而它用的是自签证书，CapacitorHttp / WebView 都会因证书不受信拒绝。这里对回环地址放宽证书校验并自动跟随重定向。
     */
    @PluginMethod
    public void httpRequest(PluginCall call) {
        final String url = call.getString("url");
        final String method = call.getString("method", "GET");
        final JSObject headers = call.getObject("headers");
        final String body = call.getString("body");
        if (url == null || url.isEmpty()) {
            call.reject("缺少 url");
            return;
        }
        new Thread(() -> {
            try {
                String current = url;
                int hops = 0;
                while (true) {
                    HttpURLConnection conn = openConnection(current, method, headers, body);
                    int code = conn.getResponseCode();
                    if (code >= 300 && code < 400 && hops < 3) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) break;
                        current = loc.startsWith("http") ? loc : new java.net.URL(new java.net.URL(current), loc).toString();
                        hops++;
                        continue;
                    }
                    InputStream is = (code >= 400) ? conn.getErrorStream() : conn.getInputStream();
                    String text = readAll(is);
                    conn.disconnect();
                    JSObject o = new JSObject();
                    o.put("status", code);
                    o.put("body", text);
                    o.put("finalUrl", current);
                    call.resolve(o);
                    return;
                }
                JSObject o = new JSObject();
                o.put("status", 0);
                o.put("body", "重定向次数过多");
                call.resolve(o);
            } catch (Exception e) {
                JSObject o = new JSObject();
                o.put("status", 0);
                o.put("body", e.getMessage() == null ? e.toString() : e.getMessage());
                call.resolve(o);
            }
        }).start();
    }

    private HttpURLConnection openConnection(String url, String method, JSObject headers, String body) throws Exception {
        java.net.URL u = new java.net.URL(url);
        boolean loopback = "127.0.0.1".equals(u.getHost()) || "localhost".equals(u.getHost());
        HttpURLConnection conn;
        if ("https".equalsIgnoreCase(u.getProtocol()) && loopback) {
            // 仅对回环地址放宽证书校验：Syncthing-Fork 的 GUI 是自签证书
            SSLContext ctxSsl = SSLContext.getInstance("TLS");
            ctxSsl.init(null, new TrustManager[]{
                    new X509TrustManager() {
                        public void checkClientTrusted(java.security.cert.X509Certificate[] c, String a) {}
                        public void checkServerTrusted(java.security.cert.X509Certificate[] c, String a) {}
                        public java.security.cert.X509Certificate[] getAcceptedIssuers() { return new java.security.cert.X509Certificate[0]; }
                    }
            }, new java.security.SecureRandom());
            conn = (HttpsURLConnection) u.openConnection();
            ((HttpsURLConnection) conn).setSSLSocketFactory(ctxSsl.getSocketFactory());
            ((HttpsURLConnection) conn).setHostnameVerifier((h, s) -> true);
        } else {
            conn = (HttpURLConnection) u.openConnection();
        }
        conn.setRequestMethod(method);
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(3000);
        conn.setReadTimeout(8000);
        if (headers != null) {
            java.util.Iterator<String> it = headers.keys();
            while (it.hasNext()) {
                String k = it.next();
                try {
                    conn.setRequestProperty(k, headers.getString(k));
                } catch (Exception ignored) {
                }
            }
        }
        if (body != null && !body.isEmpty() && !"GET".equals(method)) {
            conn.setDoOutput(true);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }
        }
        return conn;
    }

    private String readAll(InputStream is) throws Exception {
        if (is == null) return "";
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        is.close();
        return new String(bos.toByteArray(), StandardCharsets.UTF_8);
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
            writeAtomic(file(p), data.getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (Exception e) {
            call.reject("写入失败: " + e.getMessage());
        }
    }

    /** 读文件最后一个字节，用来判断上一次追加有没有写完换行符 */
    private int lastByte(File f) {
        try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(f, "r")) {
            long len = raf.length();
            if (len <= 0) return -1;
            raf.seek(len - 1);
            return raf.read();
        } catch (Exception e) {
            return -1;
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
            // 直接以追加模式写：复习日志/状态流水只增不减，每次"读全文再整份写回"是 O(n²)，
            // 几千条以后每次评分都要重写几十 KB 到几 MB（还要让 Syncthing 重传一遍）。
            boolean needSep = f.exists() && f.length() > 0 && lastByte(f) != '\n';
            try (FileOutputStream out = new FileOutputStream(f, true)) {
                if (needSep) out.write('\n');
                out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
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

    /** 只返回字节数，不把 20MB 的安装包读成 base64 传过去 */
    @PluginMethod
    public void fileSize(PluginCall call) {
        if (!check(call)) return;
        String p = call.getString("path");
        JSObject o = new JSObject();
        long size = 0;
        try {
            if (p != null) {
                File f = file(p);
                if (f.exists()) size = f.length();
            }
        } catch (Exception ignored) {
        }
        o.put("size", size);
        call.resolve(o);
    }

    /**
     * 局域网更新分发：安装知识库里 updates/ 下的新版本包。
     * 思路与 installSyncApp 一致 —— FileProvider 只能分享 file_paths.xml 里登记的目录，
     * 所以先复制进 cacheDir 再交给系统安装器。用户在系统安装器上还是要手动点「继续安装」，
     * vivo/OPPO 这类 ROM 会拦掉任何程序化的确认点击。
     */
    @PluginMethod
    public void installApk(PluginCall call) {
        JSObject o = new JSObject();
        try {
            if (!check(call)) return;
            String p = call.getString("path");
            if (p == null || p.isEmpty()) { call.reject("缺少 path"); return; }
            File src = file(p);
            if (!src.exists()) { call.reject("安装包不存在：" + p + "（可能还没同步完）"); return; }
            // 正常包 15MB 以上；太小说明 Syncthing 只同步了一部分
            if (src.length() < 1024 * 1024) { call.reject("安装包不完整（" + (src.length() / 1024) + "KB），等同步完成再试"); return; }

            android.content.Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
                try {
                    Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
                    s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(s);
                } catch (Exception ignored) {
                }
                o.put("launched", false);
                o.put("needsPermission", true);
                call.resolve(o);
                return;
            }

            File out = new File(ctx.getCacheDir(), "update.apk");
            try (FileInputStream in = new FileInputStream(src); FileOutputStream fos = new FileOutputStream(out)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
            }

            Uri uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", out);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);

            o.put("launched", true);
            o.put("needsPermission", false);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("启动安装失败: " + e.getMessage());
        }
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
            writeAtomic(f, Base64.decode(b64, Base64.DEFAULT));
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

    // —— 牌组包导入/导出 ——

    private static final int REQ_PICK_IMPORT = 9021;
    private PluginCall pendingPick = null;

    @PluginMethod
    public void pickImportFile(PluginCall call) {
        call.reject("安卓端请从「下载目录」列表选择文件");
    }

    /**
     * 直接写到公共 Download 目录。
     * 曾经试过 ACTION_CREATE_DOCUMENT，但系统保存对话框返回后插件回调没被转发，
     * 前端一直卡在"正在打包"而文件是 0 字节；同步写盘最稳，路径也能在文件管理器里找到。
     */
    @PluginMethod
    public void saveExportFile(PluginCall call) {
        if (!check(call)) return;
        String name = call.getString("name");
        String base64 = call.getString("base64");
        if (name == null || base64 == null) {
            call.reject("缺少文件名或内容");
            return;
        }
        try {
            File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, name.replaceAll("[\\\\/:*?\"<>|]", "_"));
            writeAtomic(f, Base64.decode(base64, Base64.NO_WRAP));
            JSObject o = new JSObject();
            o.put("ok", true);
            o.put("path", f.getAbsolutePath());
            call.resolve(o);
        } catch (Exception e) {
            call.reject("保存牌组包失败: " + e.getMessage());
        }
    }

    /**
     * 列出 Download 目录里的牌组包/表格，让用户在 App 内直接点选。
     * 不用系统文件选择器：部分 ROM 上 ACTION_OPEN_DOCUMENT 的结果回不到插件，前端会一直等待。
     */
    @PluginMethod
    public void listDownloads(PluginCall call) {
        if (!check(call)) return;
        JSArray arr = new JSArray();
        try {
            File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File[] fs = dir.listFiles();
            if (fs != null) {
                java.util.Arrays.sort(fs, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                for (File f : fs) {
                    String n = f.getName().toLowerCase();
                    if (!(n.endsWith(".homecards") || n.endsWith(".zip") || n.endsWith(".csv") || n.endsWith(".json") || n.endsWith(".txt"))) continue;
                    JSObject o = new JSObject();
                    o.put("name", f.getName());
                    o.put("path", f.getAbsolutePath());
                    o.put("size", f.length());
                    arr.put(o);
                    if (arr.length() >= 100) break;
                }
            }
            JSObject res = new JSObject();
            res.put("files", arr);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("读取下载目录失败: " + e.getMessage());
        }
    }

    @Override
    public void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        super.handleOnActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_IMPORT && pendingPick != null) {
            PluginCall call = pendingPick;
            pendingPick = null;
            if (resultCode != android.app.Activity.RESULT_OK || data == null || data.getData() == null) {
                call.resolve(new JSObject());
                return;
            }
            try {
                Uri uri = data.getData();
                JSObject o = new JSObject();
                o.put("name", displayName(uri));
                o.put("base64", Base64.encodeToString(readUri(uri), Base64.NO_WRAP));
                call.resolve(o);
            } catch (Exception e) {
                call.reject("读取文件失败: " + e.getMessage());
            }
            return;
        }
    }

    private byte[] readUri(Uri uri) throws Exception {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (in == null) throw new java.io.IOException("系统没有返回可读的文件流");
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private String displayName(Uri uri) {
        String n = null;
        try (android.database.Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) n = c.getString(idx);
            }
        } catch (Exception ignored) {
        }
        if (n == null) {
            String seg = uri.getLastPathSegment();
            n = seg == null ? "deck.homecards" : seg.substring(Math.max(0, seg.lastIndexOf('/') + 1));
        }
        return n == null ? "deck.homecards" : n;
    }
}
