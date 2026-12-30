package dev.osuplayer.mobile;

import android.app.*;
import android.content.*;
import android.os.*;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public final class Main extends Activity {
    private WebView web;
    private VisualCache visuals;
    private boolean watching,foreground;
    private android.widget.FrameLayout container;
    private void fullscreen(boolean show){
        Window window=getWindow();
        WindowManager.LayoutParams layout=window.getAttributes();
        layout.layoutInDisplayCutoutMode=show?(Build.VERSION.SDK_INT>=30?
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS:
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES):
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
        window.setAttributes(layout);
        if(Build.VERSION.SDK_INT>=30){
            window.setDecorFitsSystemWindows(false);
            WindowInsetsController controller=window.getInsetsController();
            if(controller!=null){
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if(show)controller.hide(WindowInsets.Type.systemBars());
                else controller.show(WindowInsets.Type.systemBars());
            }
        }else web.setSystemUiVisibility(show?5894:0);
        if(show)container.setPadding(0,0,0,0);
        container.requestApplyInsets();
    }
    public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        if(focus&&watching)fullscreen(true);
    }
    private int previousOrientation;
    private Playback player;
    private SharedPreferences prefs;
    private volatile Remote remote;
    private volatile int attempt;
    private final java.util.concurrent.atomic.AtomicInteger selection=new java.util.concurrent.atomic.AtomicInteger();
    private final ExecutorService worker=Executors.newCachedThreadPool();
    private final ServiceConnection connection=new ServiceConnection(){
        public void onServiceConnected(ComponentName n,IBinder b){
            player=((Playback.Local)b).get();
            remote=player.remote;
            web.loadUrl("https://player.invalid/index.html");
        }
        public void onServiceDisconnected(ComponentName n){finish();}
    };

    public void onCreate(Bundle state){
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::onBackPressed);
        prefs=getSharedPreferences("pc",MODE_PRIVATE);
        visuals=new VisualCache(getCacheDir());
        web=new WebView(this);
        web.setBackgroundColor(0xff16131e);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.addJavascriptInterface(new Controls(),"Phone");
        web.setWebViewClient(new WebViewClient(){
            public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){return true;}
            public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                String path=req.getUrl().getEncodedPath();
                try{
                    if(!"player.invalid".equals(req.getUrl().getAuthority())||!"https".equals(req.getUrl().getScheme()))
                        throw new IOException();
                    if(path.matches("/(index.html|mobile.js|mobile.css|web/(storyboard|auto-render|auto-mods).js)")){
                        String type=path.endsWith(".js")?"application/javascript":path.endsWith(".css")?"text/css":"text/html";
                        return new WebResourceResponse(type,"UTF-8",getAssets().open(path.substring(1)));
                    }
                    Remote r=remote;
                    if(r==null||!(path.equals("/library")||path.equals("/playlists")||path.startsWith("/song/")||path.startsWith("/media/")))
                        throw new IOException();
                    String query=req.getUrl().getEncodedQuery();
                    String range=null;
                    for(Map.Entry<String,String> h:req.getRequestHeaders().entrySet())
                        if("range".equalsIgnoreCase(h.getKey()))range=h.getValue();
                    if(path.startsWith("/media/")){
                        return visuals.serve(r,path,range,"warm".equals(query));
                    }
                    HttpsURLConnection c=r.open(path+(query==null?"":"?"+query),"GET",range);
                    int status=r.response(c);
                    if(status!=200&&status!=206){c.disconnect();throw new IOException();}
                    if(path.matches("/song/[a-f0-9]{20}/audio")&&"auto=1".equals(query)){
                        try{
                            return new WebResourceResponse("application/octet-stream",null,
                                new ByteArrayInputStream(r.prepareSong(path,c)));
                        }finally{c.disconnect();}
                    }
                    Map<String,String> headers=new HashMap<>();
                    for(String k:new String[]{"Content-Range","Accept-Ranges","Content-Length"})
                        if(c.getHeaderField(k)!=null)headers.put(k,c.getHeaderField(k));
                    headers.put("Cache-Control","no-store");
                    headers.put("X-Content-Type-Options","nosniff");
                    String mime=c.getContentType().split(";")[0];
                    return new WebResourceResponse(mime,null,status,status==200?"OK":"Partial Content",headers,
                        Remote.webStream(c));
                }catch(Exception e){
                    return new WebResourceResponse("text/plain","utf-8",404,"Unavailable",null,new ByteArrayInputStream(new byte[0]));
                }
            }
        });
        container=new android.widget.FrameLayout(this);
        container.setBackgroundColor(0xff000000);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0xff000000));
        getWindow().setStatusBarColor(0xff000000);
        getWindow().setNavigationBarColor(0xff000000);
        if(Build.VERSION.SDK_INT>=29)getWindow().setNavigationBarContrastEnforced(false);
        container.addView(web);
        setContentView(container);
        container.setOnApplyWindowInsetsListener((v,insets)->{
            if(watching)v.setPadding(0,0,0,0);
            else if(Build.VERSION.SDK_INT>=30){
                android.graphics.Insets safe=insets.getInsets(WindowInsets.Type.systemBars()|
                    WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            }else v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                         insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        fullscreen(false);
        bindService(new Intent(this,Playback.class),connection,BIND_AUTO_CREATE);
        if(Build.VERSION.SDK_INT>=33)requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},1);
    }
    private void message(int seq,String text,boolean connected){
        runOnUiThread(()->{
            if(seq==attempt&&!isDestroyed())web.evaluateJavascript("notice("+JSONObject.quote(text)+","+connected+")",null);
        });
    }
    private void connect(int seq,String host,String prefix){
        try{
            boolean saved=prefix.isEmpty();
            String pin=saved?prefs.getString("pin",""):prefix;
            String token=saved?prefs.getString("secret",""):Remote.token();
            Remote r=new Remote(host,pin,token);
            int status=r.check(!saved);
            if(!saved&&status==202){
                message(seq,"请在电脑上允许设备 "+r.id+" · 等待 90 秒",false);
                for(int i=0;i<45&&attempt==seq;i++){
                    Thread.sleep(2000);
                    if(attempt!=seq)return;
                    status=r.check(false);
                    if(status!=401)break;
                }
            }
            if(attempt!=seq)return;
            if(status!=200){
                if(saved&&status==401)prefs.edit().remove("secret").remove("pin").apply();
                message(seq,status==429?"请求过多，请稍后重试":"未获授权，请输入指纹重新配对",false);
                return;
            }
            runOnUiThread(()->{
                if(seq!=attempt||isDestroyed())return;
                if(remote!=null&&!remote.token.equals(r.token))player.stopMusic();
                remote=r;
                prefs.edit().putString("host",host).putString("pin",r.pin).putString("secret",r.token).apply();
                message(seq,"已连接",true);
            });
         }catch(java.net.ConnectException|java.net.SocketTimeoutException|java.net.NoRouteToHostException e){
            if(prefix.isEmpty()&&seq==attempt){
                message(seq,"电脑暂时离线，10 秒后自动重连",false);
                web.postDelayed(()->{
                    if(seq==attempt&&!isDestroyed())worker.execute(()->connect(seq,host,prefix));
                },10000);
            }else message(seq,"请检查电脑服务、VPN 地址与端口",false);
        }catch(Exception e){message(seq,"连接失败，请检查服务、VPN 地址、端口及证书指纹",false);}
    }
    final class Controls {
        @JavascriptInterface public void preferences(float rate,float pitch,int order){
            runOnUiThread(()->{if(player!=null)player.preferences(rate,pitch,order);});
        }
        @JavascriptInterface public void cancelCache(){visuals.cancel();}
        @JavascriptInterface public void cacheInfo(boolean clear){
            worker.execute(()->{
                long bytes=visuals.size(clear);
                runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("cacheSize("+bytes+")",null);});
            });
        }
        @JavascriptInterface public String libraryOptions(){
            String saved=prefs.getString("libraryOptions","{}");
            if(!prefs.contains("autoOffset"))return saved;
            // Read the pre-0.3.5 calibration until the full settings are saved.
            try{
                JSONObject options=new JSONObject(saved);
                options.put("autoOffset",prefs.getInt("autoOffset",0));
                return options.toString();
            }catch(JSONException invalid){return saved;}
        }
        @JavascriptInterface public void saveOptions(String json){
            if(json.length()<4000000)prefs.edit().putString("libraryOptions",json).remove("autoOffset").apply();
        }
        @JavascriptInterface public String host(){return prefs.getString("host","");}
        @JavascriptInterface public boolean paired(){return prefs.contains("secret");}
        @JavascriptInterface public void connect(String host,String pin){
            int seq=++attempt;
            worker.execute(()->Main.this.connect(seq,host,pin));
        }
        @JavascriptInterface public void cancel(){attempt++;}
        @JavascriptInterface public void disconnect(){
            attempt++;selection.incrementAndGet();visuals.cancel();remote=null;
            runOnUiThread(()->{player.stopMusic();player.remote=null;});
        }
        @JavascriptInterface public void select(String songs,int pos,boolean mixed,float rate){
            Remote r=remote;
            if(r==null)return;
            int seq=selection.incrementAndGet();
            worker.execute(()->{
                try{
                    JSONArray queue=new JSONArray(songs);
                    runOnUiThread(()->{if(selection.get()==seq&&remote==r&&!isDestroyed())player.select(r,queue,pos,mixed&&watching&&foreground,rate,rate>0&&watching&&foreground);});
                }catch(JSONException ignored){}
            });
        }
        @JavascriptInterface public void command(String action){runOnUiThread(()->player.command(action));}
        @JavascriptInterface public void seek(int position){runOnUiThread(()->player.seek(position));}
        @JavascriptInterface public void restoreRate(float rate,int generation){
            runOnUiThread(()->{
                if(player!=null&&watching&&foreground)player.restoreRate(rate,generation);
            });
        }
        @JavascriptInterface public void speed(float rate,int generation){
            runOnUiThread(()->{
                if(player!=null)player.speed(watching&&foreground?rate:1f,generation);
            });
        }
        @JavascriptInterface public void mix(boolean active,int generation){
            runOnUiThread(()->{if(player!=null)player.mix(active&&watching&&foreground,generation);});
        }
        @JavascriptInterface public void stage(boolean show){
            runOnUiThread(()->{
                if(!show){
                    if(remote!=null)remote.clearPrepared();
                    if(player!=null)player.endAuto();
                }
                if(watching==show)return;
                watching=show;
                if(show)previousOrientation=getRequestedOrientation();
                setRequestedOrientation(show?android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE:previousOrientation);
                web.setKeepScreenOn(show);
                fullscreen(show);
            });
        }
    }
    private final Runnable tick=new Runnable(){
        public void run(){
            if(remote!=null&&remote.revoked){
                remote=null;
                prefs.edit().remove("pin").remove("secret").apply();
                player.stopMusic();
                player.remote=null;
                web.evaluateJavascript("window.revoked&&revoked()",null);
            }
            if(player!=null)web.evaluateJavascript("window.sync&&sync("+player.clock()+")",null);
            web.postDelayed(this,watching?33:100);
        }
    };
    protected void onResume(){super.onResume();foreground=true;web.onResume();web.post(tick);}
    protected void onPause(){foreground=false;if(player!=null){player.endAuto();player.command("resumeBuffer");}web.removeCallbacks(tick);web.onPause();super.onPause();}
    public void onBackPressed(){web.evaluateJavascript("window.back&&back()",
        result->{if(!"true".equals(result))moveTaskToBack(true);});}
    protected void onDestroy(){
        attempt++;worker.shutdownNow();unbindService(connection);web.destroy();super.onDestroy();
    }
}
