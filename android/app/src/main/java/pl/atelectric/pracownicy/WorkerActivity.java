package pl.atelectric.pracownicy;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.google.firebase.messaging.FirebaseMessaging;
import org.json.JSONObject;
import java.util.Collections;
import java.util.UUID;

public final class WorkerActivity extends Activity {
    private static final String ORIGIN = "https://atelectric-strona-git-crm-panel-v1-mela72-cryptos-projects.vercel.app";
    private static final String HOME = ORIGIN + "/mobile/worker/index.html";
    private static final int REQUEST_NOTIFICATIONS = 935;
    private WebView web;
    private SharedPreferences prefs;
    private JavaScriptReplyProxy awaitingPermission;
    private String awaitingId;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("at_native", MODE_PRIVATE);
        WorkerMessagingService.createChannel(this);
        web = new WebView(this);
        web.setBackgroundColor(0xff111827);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                if(!req.isForMainFrame()) return true;
                Uri uri=req.getUrl();
                if (allowed(uri)) return false;
                String scheme=uri.getScheme();
                if (("https".equals(scheme)||"mailto".equals(scheme)||"tel".equals(scheme)||"geo".equals(scheme)) && req.hasGesture()) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,uri)); } catch (Exception ignored) {}
                }
                return true;
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web,"ATNativePush",Collections.singleton(ORIGIN),
                (view,message,sourceOrigin,isMainFrame,reply)->{
                    if(!isMainFrame || !ORIGIN.equals(sourceOrigin.toString()) || view.getUrl()==null || !allowed(Uri.parse(view.getUrl()))) return;
                    try {
                        JSONObject req=new JSONObject(message.getData());
                        final String id=req.getString("id"), action=req.getString("action");
                        if(id.length()>100) return;
                        runOnUiThread(()->handle(id,action,reply));
                    }catch(Exception ignored){}
                });
        }
        setContentView(web);
        web.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        openIntent(getIntent());
    }
    private boolean allowed(Uri uri){
        return uri!=null && "https".equals(uri.getScheme()) && Uri.parse(ORIGIN).getHost().equals(uri.getHost()) &&
            (uri.getPort()==-1||uri.getPort()==443) && uri.getPath()!=null && uri.getPath().startsWith("/mobile/worker/");
    }
    private void openIntent(Intent intent){
        String screen=intent==null?null:intent.getStringExtra("screen");
        if("offers".equals(screen))web.loadUrl(ORIGIN+"/mobile/worker/ops.html?tab=offers");else web.loadUrl(HOME);
    }
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);openIntent(intent);}
    @Override protected void onPause(){CookieManager.getInstance().flush();super.onPause();}
    @Override public void onBackPressed(){if(web.canGoBack())web.goBack();else super.onBackPressed();}
    private String permission(){
        NotificationManager manager=getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
            return prefs.getBoolean("asked",false)?"denied":"default";
        if(manager==null||!manager.areNotificationsEnabled())return "denied";
        android.app.NotificationChannel c=manager.getNotificationChannel(WorkerMessagingService.CHANNEL);
        return c!=null&&c.getImportance()==NotificationManager.IMPORTANCE_NONE?"denied":"granted";
    }
    private String installation(){
        String id=prefs.getString("installation",null);
        if(id==null){id=UUID.randomUUID().toString();prefs.edit().putString("installation",id).apply();}
        return id;
    }
    private void reply(String id,JavaScriptReplyProxy target,String token,String error){
        try {
            JSONObject data=new JSONObject();data.put("id",id);data.put("permission",permission());
            data.put("optedOut",prefs.getBoolean("optedOut",false));
            if(token!=null){data.put("token",token);data.put("installation",installation());}
            if(error!=null)data.put("error",error);
            target.postMessage(data.toString());
        }catch(Exception ignored){}
    }
    private void token(String id,JavaScriptReplyProxy target){
        if(!"granted".equals(permission())||prefs.getBoolean("optedOut",false)){reply(id,target,null,null);return;}
        try {
            FirebaseMessaging m=FirebaseMessaging.getInstance();m.setAutoInitEnabled(true);
            m.getToken().addOnCompleteListener(this,task->{
                if(task.isSuccessful())reply(id,target,task.getResult(),null);else reply(id,target,null,"Nie można uzyskać identyfikatora Firebase. Sprawdź internet i Usługi Google Play.");
            });
        }catch(Exception e){reply(id,target,null,"Usługa powiadomień Firebase jest niedostępna.");}
    }
    private void handle(String id,String action,JavaScriptReplyProxy reply){
        switch(action){
            case "status":token(id,reply);break;
            case "enable":
                prefs.edit().putBoolean("optedOut",false).apply();
                if("granted".equals(permission())){token(id,reply);break;}
                if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED &&
                    (!prefs.getBoolean("asked",false)||shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))){
                    if(awaitingPermission!=null){reply(id,reply,null,"Poczekaj na zgodę telefonu.");break;}
                    awaitingId=id;awaitingPermission=reply;prefs.edit().putBoolean("asked",true).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},REQUEST_NOTIFICATIONS);
                }else {
                    try{startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName()));}catch(Exception ignored){}
                    reply(id,reply,null,null);
                }break;
            case "disable":case "logout":
                prefs.edit().putBoolean("optedOut","disable".equals(action)).apply();
                try{FirebaseMessaging m=FirebaseMessaging.getInstance();m.setAutoInitEnabled(false);m.deleteToken().addOnCompleteListener(this,task->reply(id,reply,null,task.isSuccessful()?null:"Telefon nie potwierdził wyłączenia."));}
                catch(Exception e){reply(id,reply,null,"Telefon nie potwierdził wyłączenia.");}break;
            default:reply(id,reply,null,"Nieobsługiwana operacja.");
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==REQUEST_NOTIFICATIONS&&awaitingPermission!=null){
            JavaScriptReplyProxy proxy=awaitingPermission;String id=awaitingId;awaitingPermission=null;awaitingId=null;token(id,proxy);
        }
    }
}
