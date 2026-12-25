package pl.atelectric.administrator;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/** Opt-in self-updates. Only installs a newer, checksum-verified APK of this own package,
 * with the same signing certificate, using Android's normal PackageInstaller. */
public final class AppUpdater extends JobService {
    private static final String MANIFEST = "https://atelectric-strona-git-crm-panel-v1-mela72-cryptos-projects.vercel.app/mobile/android-updates.json";
    private static final String ROLE = "admin";
    private static final String APK = "AT-ELECTRIC-Administrator.apk";
    private static final String RELEASE_PREFIX = "https://github.com/mela72-crypto/atelectric-strona/releases/download/android-release-";
    private static final String PREFS = "at_updates";
    private static final String CHANNEL = "at_electric_updates";
    private static final int PERIODIC_JOB = 41801, ONCE_JOB = 41802, NOTIFICATION = 41803;
    private static final long QUIET_MS = 180000L, MAX_APK = 50L*1024*1024;
    private static final AtomicBoolean WORKING = new AtomicBoolean(false);
    private static volatile boolean visible;
    private volatile boolean cancelled;
    private Thread thread;

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE); }
    static boolean enabled(Context c) { return prefs(c).getBoolean("enabled", false); }
    static boolean permitted(Context c) { return c.getPackageManager().canRequestPackageInstalls(); }
    static String status(Context c) {
        if (!enabled(c)) return "Wyłączone";
        if (!permitted(c)) return "Wymagana jednorazowa zgoda Androida";
        return prefs(c).getString("status", "Aktywne — telefon sprawdzi dostępność w tle");
    }
    static void enable(Context c) {
        prefs(c).edit().putBoolean("enabled",true).remove("status").apply();
        schedule(c, true);
        if (!permitted(c)) {
            try { c.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:"+c.getPackageName()))); }
            catch (Exception ignored) {}
        }
    }
    static void disable(Context c) {
        prefs(c).edit().putBoolean("enabled",false).apply();
        JobScheduler js=c.getSystemService(JobScheduler.class);
        if(js!=null){js.cancel(PERIODIC_JOB);js.cancel(ONCE_JOB);}
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        if(nm!=null)nm.cancel(NOTIFICATION);
        int session=prefs(c).getInt("session",-1);
        if(session>=0)try{c.getPackageManager().getPackageInstaller().abandonSession(session);}catch(Exception ignored){}
        prefs(c).edit().remove("session").remove("attempt").remove("attemptCode").remove("status").apply();
    }
    static void started(Context c) {
        visible=true;
        schedule(c,false);
    }
    static void stopped(Context c, boolean photoInProgress) {
        visible=photoInProgress;
        prefs(c).edit().putLong("lastStop",System.currentTimeMillis()).apply();
        if (!photoInProgress) schedule(c,true);
    }
    private static void schedule(Context c, boolean once) {
        if(!enabled(c))return;
        JobScheduler js=c.getSystemService(JobScheduler.class);
        if(js==null)return;
        ComponentName service=new ComponentName(c,AppUpdater.class);
        try {
            if(js.getPendingJob(PERIODIC_JOB)==null)js.schedule(new JobInfo.Builder(PERIODIC_JOB,service)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setRequiresBatteryNotLow(true)
                .setPeriodic(60*60*1000L).setPersisted(true).build());
            if(once)js.schedule(new JobInfo.Builder(ONCE_JOB,service)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setRequiresBatteryNotLow(true)
                .setMinimumLatency(QUIET_MS).build());
        } catch(Exception ignored){}
    }
    private static boolean quiet(Context c) {
        long stopped=prefs(c).getLong("lastStop",0L);
        return !visible && (stopped==0L || System.currentTimeMillis()-stopped>=QUIET_MS-1000L);
    }
    @Override public boolean onStartJob(JobParameters params) {
        if(!enabled(this)||!permitted(this)||!quiet(this)||!WORKING.compareAndSet(false,true))return false;
        cancelled=false;
        thread=new Thread(()->{
            try{perform();}
            catch(Exception e){if(!cancelled)state("Sprawdzimy ponownie przy następnym sprawdzeniu");}
            finally{WORKING.set(false);if(!cancelled)jobFinished(params,false);}
        },"at-updates");
        thread.start();return true;
    }
    @Override public boolean onStopJob(JobParameters params) {
        cancelled=true;if(thread!=null)thread.interrupt();return true;
    }
    private void state(String value){prefs(this).edit().putString("status",value).apply();}
    private boolean allowedToInstall() { return !cancelled && enabled(this) && permitted(this) && quiet(this); }
    private static long code(PackageInfo p) { return Build.VERSION.SDK_INT>=28?p.getLongVersionCode():p.versionCode; }
    private static int signingFlag(){return Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;}
    private static Set<Signature> signers(PackageInfo p) {
        Signature[] sig=Build.VERSION.SDK_INT>=28?(p.signingInfo==null?null:p.signingInfo.getApkContentsSigners()):p.signatures;
        return sig==null?new HashSet<>():new HashSet<>(Arrays.asList(sig));
    }
    private static boolean https(URL u) {
        return "https".equals(u.getProtocol())&&u.getUserInfo()==null&&(u.getPort()==-1||u.getPort()==443);
    }
    private static boolean releaseHost(URL u) {
        return https(u)&&("github.com".equals(u.getHost())||"release-assets.githubusercontent.com".equals(u.getHost())||
            "objects.githubusercontent.com".equals(u.getHost())||"github-releases.githubusercontent.com".equals(u.getHost()));
    }
    private HttpURLConnection connect(URL initial, boolean asset) throws Exception {
        URL u=initial;
        for(int i=0;i<6;i++) {
            if(cancelled||!(asset?releaseHost(u):https(u)&&MANIFEST.equals(u.toString())))throw new SecurityException("URL");
            HttpURLConnection c=(HttpURLConnection)u.openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(30000);
            c.setRequestProperty("Accept-Encoding","identity");c.setUseCaches(false);
            int status=c.getResponseCode();
            if(asset && (status==301||status==302||status==303||status==307||status==308)) {
                String location=c.getHeaderField("Location");c.disconnect();
                if(location==null)throw new SecurityException("redirect");
                u=new URL(u,location);continue;
            }
            if(status!=200){c.disconnect();throw new IllegalStateException("HTTP "+status);}
            return c;
        }
        throw new SecurityException("redirect limit");
    }
    private void copy(InputStream in,OutputStream out,long max,MessageDigest digest) throws Exception {
        byte[] buf=new byte[32768];long count=0;int n;
        while((n=in.read(buf))!=-1) {
            if(cancelled||Thread.currentThread().isInterrupted())throw new InterruptedException();
            count+=n;if(count>max)throw new SecurityException("size");
            out.write(buf,0,n);if(digest!=null)digest.update(buf,0,n);
        }
    }
    private static String hex(byte[] bytes) {
        StringBuilder b=new StringBuilder();for(byte v:bytes)b.append(String.format(Locale.ROOT,"%02x",v&0xff));return b.toString();
    }
    private void perform() throws Exception {
        PackageManager pm=getPackageManager();
        PackageInfo installed=pm.getPackageInfo(getPackageName(),signingFlag());
        JSONObject manifest;
        HttpURLConnection meta=connect(new URL(MANIFEST),false);
        try(InputStream in=meta.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
            copy(in,out,65536,null);manifest=new JSONObject(out.toString("UTF-8"));
        }finally{meta.disconnect();}
        JSONObject entry=manifest.optJSONObject(ROLE);
        long version=entry==null?0:entry.optLong("versionCode",0);
        if(version<=code(installed)){state("Aktualna wersja");return;}
        if(version>999999999L)throw new SecurityException("version");
        String url=entry.optString("url",""),sha=entry.optString("sha256","").toLowerCase(Locale.ROOT);
        if(!url.equals(RELEASE_PREFIX+version+"/"+APK)||!sha.matches("[0-9a-f]{64}"))throw new SecurityException("manifest");
        long oldAttempt=prefs(this).getLong("attempt",0);
        if(prefs(this).getLong("attemptCode",0)==version&&System.currentTimeMillis()-oldAttempt<24*60*60*1000L)return;
        if(!allowedToInstall())return;
        File file=File.createTempFile("verified-update-",".apk",getCacheDir());
        try {
            MessageDigest digest=MessageDigest.getInstance("SHA-256");
            HttpURLConnection download=connect(new URL(url),true);
            try(InputStream in=download.getInputStream();FileOutputStream out=new FileOutputStream(file)){
                copy(in,out,MAX_APK,digest);
            }finally{download.disconnect();}
            if(!sha.equals(hex(digest.digest())))throw new SecurityException("checksum");
            PackageInfo candidate=pm.getPackageArchiveInfo(file.getAbsolutePath(),signingFlag());
            Set<Signature> trusted=signers(installed);
            if(candidate==null||!getPackageName().equals(candidate.packageName)||code(candidate)!=version||
                trusted.isEmpty()||!trusted.equals(signers(candidate)))throw new SecurityException("package/signature");
            if(!allowedToInstall())return;
            PackageInstaller pi=pm.getPackageInstaller();
            PackageInstaller.SessionParams sp=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            sp.setAppPackageName(getPackageName());sp.setSize(file.length());
            if(Build.VERSION.SDK_INT>=31)sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int id=pi.createSession(sp);
            boolean committed=false;
            try(PackageInstaller.Session session=pi.openSession(id);InputStream in=new java.io.FileInputStream(file)){
                try(OutputStream out=session.openWrite("base.apk",0,file.length())){copy(in,out,MAX_APK,null);session.fsync(out);}
                if(!allowedToInstall())return;
                Intent callback=new Intent(this,ResultReceiver.class).setAction(getPackageName()+".UPDATE_STATUS");
                int flags=PendingIntent.FLAG_UPDATE_CURRENT;
                if(Build.VERSION.SDK_INT>=31)flags|=PendingIntent.FLAG_MUTABLE;
                PendingIntent result=PendingIntent.getBroadcast(this,id,callback,flags);
                prefs(this).edit().putLong("attempt",System.currentTimeMillis()).putLong("attemptCode",version)
                    .putInt("session",id).putString("status","Przekazano sprawdzoną aktualizację Androidowi").commit();
                session.commit(result.getIntentSender());committed=true;
            }finally{if(!committed){try{pi.abandonSession(id);}catch(Exception ignored){}prefs(this).edit().remove("attempt").remove("attemptCode").remove("session").apply();}}
        }finally{file.delete();}
    }
    public static final class ResultReceiver extends BroadcastReceiver {
        @Override public void onReceive(Context c,Intent intent) {
            if (!((c.getPackageName()+".UPDATE_STATUS").equals(intent.getAction()))) return;
            int status=intent.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
            SharedPreferences p=prefs(c);
            if(status==PackageInstaller.STATUS_PENDING_USER_ACTION) {
                if(!enabled(c))return;
                p.edit().putString("status","Android wymaga potwierdzenia aktualizacji").apply();
                Intent confirmation=intent.getParcelableExtra(Intent.EXTRA_INTENT);
                NotificationManager nm=c.getSystemService(NotificationManager.class);
                if(confirmation==null||nm==null||!nm.areNotificationsEnabled())return;
                nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Aktualizacje A.T.-ELECTRIC",NotificationManager.IMPORTANCE_DEFAULT));
                try {
                    PendingIntent open=PendingIntent.getActivity(c,NOTIFICATION,confirmation,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
                    nm.notify(NOTIFICATION,new Notification.Builder(c,CHANNEL).setSmallIcon(android.R.drawable.stat_sys_download_done)
                        .setContentTitle("A.T.-ELECTRIC — aktualizacja").setContentText("Android prosi o potwierdzenie instalacji.").setContentIntent(open).setAutoCancel(true).build());
                }catch(Exception ignored){}
            }else {
                p.edit().remove("session").putString("status",status==PackageInstaller.STATUS_SUCCESS?"Aktualizacja zainstalowana":"Aktualizacja przerwana; ponowimy sprawdzenie").apply();
            }
        }
    }
}
