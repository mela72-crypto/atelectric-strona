package pl.atelectric.administrator;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class AdminMessagingService extends FirebaseMessagingService {
    public static final String CHANNEL="at_electric_jobs";
    public static void createChannel(Context context) {
        NotificationManager manager=context.getSystemService(NotificationManager.class);
        if(manager!=null){
            NotificationChannel channel=new NotificationChannel(CHANNEL,"Zgłoszenia i przypomnienia",NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Odpowiedzi pracowników, przypomnienia i powiadomienia firmowe");
            manager.createNotificationChannel(channel);
        }
    }
    @Override public void onMessageReceived(RemoteMessage message){
        createChannel(this);
        NotificationManager manager=getSystemService(NotificationManager.class);
        if(manager==null||!manager.areNotificationsEnabled())return;
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)return;
        RemoteMessage.Notification n=message.getNotification();
        String body=n==null?null:n.getBody();if(body==null)body="Masz nowe powiadomienie. Otwórz aplikację.";
        String screen="offers".equals(message.getData().get("screen"))?"offers":"home";
        String tag=message.getData().get("tag");if(tag==null)tag="at-electric";
        Intent i=new Intent(this,AdminActivity.class).putExtra("screen",screen).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent p=PendingIntent.getActivity(this,tag.hashCode(),i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification=new Notification.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("A.T.-ELECTRIC").setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
            .setContentIntent(p).setAutoCancel(true).build();
        manager.notify(tag,1,notification);
    }
}
