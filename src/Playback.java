package dev.osuplayer.mobile;

import android.app.*;
import android.content.*;
import android.media.*;
import android.media.session.*;
import android.os.*;
import org.json.*;
import java.util.concurrent.*;

public final class Playback extends Service {
    final class Local extends Binder { Playback get(){return Playback.this;} }
    private final ExecutorService io=Executors.newFixedThreadPool(2);
    private final Handler main=new Handler(Looper.getMainLooper());
    private final AudioAttributes music=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    private AudioManager audio;
    private AudioFocusRequest focus;
    private MediaPlayer player;
    private Remote.Audio source;
    private MediaSession session;
    private PendingIntent activity;
    private boolean ready,want,resume,started;
    private int index,generation,revision;
    private boolean seeking,mixed;
    private float speed=1f,baseSpeed=1f;
    private float normal=1f,pitch=1f,appliedPitch=1f;
    private boolean auto;
    private final PlayOrder order=new PlayOrder();
    void preferences(float rate,float tone,int mode){
        if(!Float.isFinite(rate)||!Float.isFinite(tone)||rate<.5f||rate>2f||tone<.5f||tone>2f)return;
        normal=rate;pitch=tone;order.mode=mode;
        if(!auto){baseSpeed=normal;speed(normal,-1);}
    }
    void speed(float value,int expected){
        float tone=auto?1f:pitch;
        if(expected!=-1&&expected!=generation)return;
        if(!ready||(value==speed&&tone==appliedPitch)||value<.5f||value>2f||!Float.isFinite(value))return;
        // Setting PlaybackParams can start a paused player.
        if(!running())return;
        try{
            player.setPlaybackParams(new PlaybackParams().allowDefaults().setPitch(tone).setSpeed(value));
            speed=value;appliedPitch=tone;error="";
            update();
        }catch(IllegalArgumentException|IllegalStateException unsupported){
            error="设备不支持此倍速或音高组合";
        }
    }
    void restoreRate(float rate,int expected){
        if(expected!=generation||!Float.isFinite(rate)||rate<.5f||rate>2f)return;
        auto=true;baseSpeed=rate;
        speed(rate,expected);
    }
    void endAuto(){
        auto=false;baseSpeed=normal;
        speed(normal,-1);
        mix(false,-1);
    }
    void mix(boolean active,int expected){
        if(expected!=-1&&expected!=generation)return;
        mixed=active;
        if(player!=null){
            float gain=active?0f:1f;
            player.setVolume(gain,gain);
        }
    }
    private JSONArray queue=new JSONArray();
    Remote remote;
    String id="",error="";
    // Stop playing buffered data after access is revoked, even with the screen off.
    private final Runnable heartbeat=new Runnable(){
        public void run(){
            if(!started)return;
            Remote server=remote;
            int g=generation;
            io.execute(()->{
                int status=0;
                try{status=server.check(false);}catch(Exception ignored){}
                final int result=status;
                main.post(()->{
                    if(g!=generation)return;
                    if(result==200)main.postDelayed(this,15000);
                    else if(result==401){server.revoked=true;stopMusic();}
                    else failure();
                });
            });
        }
    };
    private final BroadcastReceiver noisy=new BroadcastReceiver(){
        public void onReceive(Context ctx,Intent i){pause();}
    };
    public IBinder onBind(Intent i){return new Local();}
    public void onCreate(){
        super.onCreate();
        audio=getSystemService(AudioManager.class);
        focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(music)
            .setOnAudioFocusChangeListener(change->{
                if(change==AudioManager.AUDIOFOCUS_GAIN){if(resume)play();}
                else {boolean temporary=want&&change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT;pause();resume=temporary;}
            }).build();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel("music","音乐播放",NotificationManager.IMPORTANCE_LOW));
        activity=PendingIntent.getActivity(this,0,new Intent(this,Main.class),PendingIntent.FLAG_IMMUTABLE);
        session=new MediaSession(this,"osu!player");
        session.setSessionActivity(activity);
        session.setCallback(new MediaSession.Callback(){
            public void onPlay(){play();}
            public void onPause(){pause();}
            public void onSkipToNext(){step(1);}
            public void onSkipToPrevious(){step(-1);}
            public void onSeekTo(long ms){seek(ms);}
            public void onStop(){stopMusic();}
        });
        IntentFilter filter=new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(noisy,filter,RECEIVER_NOT_EXPORTED);
        else registerReceiver(noisy,filter);
    }
    public int onStartCommand(Intent i,int flags,int startId){
        if(i!=null)command(i.getAction());
        return START_NOT_STICKY;
    }
    private boolean buffering;
    void command(String act){
        if("buffer".equals(act)){
            buffering=true;
            if(running())player.pause();
            update();
            return;
        }
        if("resumeBuffer".equals(act)){
            if(buffering){buffering=false;if(want)play();}
            return;
        }
        if("stop".equals(act)){stopMusic();return;}
        if(queue.length()==0)return;
        if("next".equals(act))step(1);
        if("prev".equals(act))step(-1);
        if("toggle".equals(act)){if(want)pause();else play();}
    }
    private Notification.Action button(int icon,String name,String action){
        Intent i=new Intent(this,Playback.class).setAction(action);
        return new Notification.Action.Builder(icon,name,PendingIntent.getService(this,0,i,PendingIntent.FLAG_IMMUTABLE)).build();
    }
    // The MediaSession, WebView and hit scheduler use trimmed song time.
    // Convert in media milliseconds, before playback-rate extrapolation.
    int time(){return ready?Math.max(0,player.getCurrentPosition()-source.leadMs()):0;}
    int duration(){return ready?Math.max(0,player.getDuration()-source.leadMs()):0;}
    boolean running(){return ready&&player.isPlaying();}
    String clock(){
        boolean moving=!seeking&&running();
        double position=time();
        if(moving){
            MediaTimestamp ts=player.getTimestamp();
            if(ts!=null&&ts.getAnchorMediaTimeUs()>=0&&ts.getMediaClockRate()>0){
                double projected=ts.getAnchorMediaTimeUs()/1000.0-source.leadMs()+
                    (System.nanoTime()-ts.getAnchorSystemNanoTime())/1e6*ts.getMediaClockRate();
                // Some decoders briefly report the old anchor after a seek.
                if(Math.abs(projected-position)<200)position=Math.max(0,projected);
            }
        }
        return new JSONArray().put(id).put(Double.valueOf(position)).put(duration()).put(moving)
            .put(want).put(error).put(System.currentTimeMillis()).put(generation).put(revision).put(Double.valueOf(speed)).toString();
    }
    void update(){
        if(!started)return;
        JSONObject item=queue.optJSONObject(index);
        String title=item.optString("t"),artist=item.optString("a");
        session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE,title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST,artist).putLong(MediaMetadata.METADATA_KEY_DURATION,duration()).build());
        int state=(!ready||buffering)?PlaybackState.STATE_BUFFERING:want?PlaybackState.STATE_PLAYING:PlaybackState.STATE_PAUSED;
        session.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY|
            PlaybackState.ACTION_PAUSE|PlaybackState.ACTION_PLAY_PAUSE|PlaybackState.ACTION_SKIP_TO_NEXT|
            PlaybackState.ACTION_SKIP_TO_PREVIOUS|PlaybackState.ACTION_SEEK_TO|PlaybackState.ACTION_STOP)
            .setState(state,time(),running()?speed:0).build());
        Notification n=new Notification.Builder(this,"music").setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title).setContentText(artist).setContentIntent(activity).setOngoing(want)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(button(android.R.drawable.ic_media_previous,"上一首","prev"))
            .addAction(button(want?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play,want?"暂停":"播放","toggle"))
            .addAction(button(android.R.drawable.ic_media_next,"下一首","next"))
            .addAction(button(android.R.drawable.ic_menu_close_clear_cancel,"停止","stop"))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2)).build();
        startForeground(10,n);
    }
    void select(Remote r,JSONArray songs,int position,boolean autoMix,float rate,boolean demonstration){
        if(songs.optJSONObject(position)==null)return;
        remote=r;queue=songs;index=position;mixed=autoMix;
        order.reset();
        auto=demonstration;
        baseSpeed=auto&&Float.isFinite(rate)&&rate>=.5f&&rate<=2f?rate:normal;
        load();
    }
    void step(int delta){
        if(queue.length()==0)return;
        auto=false;baseSpeed=normal;mixed=false;
        index=order.step(index,queue.length(),delta);
        load();
    }
    private void release(){
        main.removeCallbacks(heartbeat);
        generation++;buffering=false;speed=appliedPitch=1f;seeking=false;ready=false;resume=false;
        if(source!=null){source.close();source=null;}
        if(player!=null){player.release();player=null;}
    }
    private void load(){
        release();
        error="";
        id=queue.optJSONObject(index).optString("id");
        if(!id.matches("[a-f0-9]{20}")){failure();return;}
        if(!started){startService(new Intent(this,Playback.class));started=true;}
        want=true;
        session.setActive(true);
        main.postDelayed(heartbeat,15000);
        update();
        final Remote server=remote;
        final String song=id;
        final boolean streamAuto=auto&&!mixed;
        int g=generation;
        io.execute(()->{
            try{
                Remote.Audio data=server.new Audio(song);
                if(streamAuto)data.prepareStream();
                main.post(()->{
                    if(g!=generation){data.close();return;}
                    source=data;
                    try{
                        player=new MediaPlayer();
                        player.setAudioAttributes(music);
                        if(mixed)player.setVolume(0f,0f);
                        player.setWakeMode(this,PowerManager.PARTIAL_WAKE_LOCK);
                        player.setOnPreparedListener(p->{if(g==generation){ready=true;if(want)play();else update();}});
                        player.setOnCompletionListener(p->{
                            if(g!=generation)return;
                            if(order.repeat(queue.length())){seek(0);play();}
                            else step(1);
                        });
                        player.setOnErrorListener((p,w,x)->{if(g==generation)failure();return true;});
                        player.setOnSeekCompleteListener(p->{if(g==generation){seeking=false;revision++;update();}});
                        player.setDataSource(data);
                        player.prepareAsync();
                    }catch(Exception e){failure();}
                });
            }catch(Exception e){main.post(()->{if(g==generation)failure();});}
        });
    }
    private void failure(){
        stopMusic();
        error="无法播放，请检查电脑服务、授权和音频格式";
    }
    void play(){
        if(!started)return;
        resume=false;
        want=true;
        if(ready&&!buffering){
            if(audio.requestAudioFocus(focus)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED){player.start();speed(baseSpeed,-1);}
            else want=false;
        }
        update();
    }
    void pause(){
        speed(baseSpeed,-1);
        want=resume=false;
        if(running())player.pause();
        update();
    }
    void seek(long t){
        if(!ready)return;
        seeking=true;
        revision++;
        // Seeking to zero must retain the first frame for decoder priming.
        player.seekTo(t<=0?0:Math.min(duration(),t)+source.leadMs(),MediaPlayer.SEEK_CLOSEST);
    }
    void stopMusic(){
        release();auto=mixed=false;want=started=false;id="";error="";
        queue=new JSONArray();
        audio.abandonAudioFocusRequest(focus);
        session.setPlaybackState(new PlaybackState.Builder().setState(PlaybackState.STATE_STOPPED,0,0).build());
        session.setMetadata(null);
        session.setActive(false);
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    public void onDestroy(){
        stopMusic();unregisterReceiver(noisy);session.release();io.shutdownNow();super.onDestroy();
    }
}
