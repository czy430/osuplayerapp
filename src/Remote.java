package dev.osuplayer.mobile;

import android.media.MediaDataSource;
import android.os.Build;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.*;
import java.util.Locale;
import javax.net.ssl.*;


/** The first connection uses the prefix typed from the PC. Subsequent requests pin the full digest. */
final class Remote {
    final String host, token, id;
    volatile String pin;
    volatile boolean revoked;
    int response(HttpsURLConnection connection)throws IOException {
        int status=connection.getResponseCode();
        if(status==401)revoked=true;
        return status;
    }
    private final SSLSocketFactory factory;

    static String hex(byte[] bytes) {
        StringBuilder s=new StringBuilder();
        for(byte b:bytes) s.append(String.format(Locale.ROOT,"%02x",b&255));
        return s.toString();
    }
    static String token() {
        byte[] bytes=new byte[32];
        new SecureRandom().nextBytes(bytes);
        return hex(bytes);
    }

    Remote(String address,String fingerprint,String secret) throws Exception {
        if(!address.matches("(\\d{1,3}\\.){3}\\d{1,3}:\\d{1,5}") ||
           !fingerprint.matches("[a-f0-9]{16}([a-f0-9]{48})?") || !secret.matches("[a-f0-9]{64}"))
            throw new IOException("请检查 IPv4、端口和 16 位证书指纹");
        host=address;
        token=secret;
        id=hex(MessageDigest.getInstance("SHA-256").digest(token.getBytes("UTF-8"))).substring(0,8);
        pin=fingerprint;
        SSLContext ctx=SSLContext.getInstance("TLS");
        ctx.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] chain,String type) throws CertificateException {
                throw new CertificateException();
            }
            public void checkServerTrusted(X509Certificate[] chain,String type) throws CertificateException {
                try {
                    chain[0].checkValidity();
                    String digest=hex(MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded()));
                    if(!digest.startsWith(pin))throw new CertificateException("证书指纹不匹配");
                    pin=digest;
                }catch(NoSuchAlgorithmException e){throw new CertificateException(e);}
            }
        }},null);
        factory=ctx.getSocketFactory();
    }

    HttpsURLConnection open(String path,String method,String range) throws IOException {
        URL url=new URL("https://"+host+path);
        if(!url.getAuthority().equals(host))throw new IOException();
        HttpsURLConnection c=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
        c.setSSLSocketFactory(factory);
        // The authenticated identity is the pinned certificate, independent of VPN IP.
        c.setHostnameVerifier((hostname,session)->hostname.equals(url.getHost()) && pin.length()==64);
        c.setConnectTimeout(5500);
        c.setReadTimeout(15000);
        c.setUseCaches(false);
        c.setInstanceFollowRedirects(false);
        c.setRequestMethod(method);
        c.setRequestProperty("Authorization","Bearer "+token);
        if(range!=null){
            c.setRequestProperty("Range",range);
            c.setRequestProperty("Accept-Encoding","identity");
        }
        if(method.equals("POST")){
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(0);
            c.getOutputStream().close();
        }
        return c;
    }

    // Android WebView 101 may seek to the requested offset again on a 206 stream.
    // Acknowledge only that initial absolute skip. Normal relative skips still read forward.
    static InputStream webStream(HttpsURLConnection connection) throws IOException {
        String contentRange=connection.getHeaderField("Content-Range");
        long start=0;
        if(connection.getResponseCode()==206&&contentRange!=null&&contentRange.matches("bytes [0-9]+-[0-9]+/[0-9]+"))
            start=Long.parseLong(contentRange.substring(6,contentRange.indexOf('-')));
        return positioned(connection.getInputStream(),start,connection);
    }
    static InputStream positioned(InputStream stream,long offset,HttpsURLConnection connection){

        return new FilterInputStream(stream){
            private boolean initial=true;
            public int read()throws IOException{initial=false;return super.read();}
            public int read(byte[] b,int off,int len)throws IOException{
                if(len>0)initial=false;
                return super.read(b,off,len);
            }
            public long skip(long n)throws IOException{
                if(n<=0)return 0;
                boolean alreadyPositioned=initial&&n==offset;
                initial=false;
                return alreadyPositioned?n:super.skip(n);
            }
            public void close()throws IOException{try{super.close();}finally{if(connection!=null)connection.disconnect();}}
        };
    }
    int check(boolean pair) throws IOException {
        HttpsURLConnection c=pair?open("/pair?name="+URLEncoder.encode(Build.MODEL,"UTF-8"),"POST",null)
                                 :open("/session","HEAD",null);
        try{return c.getResponseCode();} finally{c.disconnect();}
    }

    // Share the compressed Auto source with the Android background player.
    // This is a one-song, in-memory handoff. Normal streaming still uses byte ranges.
    private byte[] prepared;
    private String preparedPath;
    byte[] prepareSong(String path,HttpsURLConnection c)throws IOException {
        long length=c.getContentLengthLong();
        if(length<1||length>32L*1024*1024)throw new IOException("Auto size limit");
        byte[] bytes=new byte[(int)length];
        try(DataInputStream input=new DataInputStream(c.getInputStream())){input.readFully(bytes);}
        synchronized(this){prepared=bytes;preparedPath=path;}
        return bytes;
    }
    synchronized void clearPrepared(){prepared=null;preparedPath=null;}
    // Keep a bounded window. Seeking outside it starts a fresh authenticated Range request.
    final class Audio extends MediaDataSource {
        final String path;
        final long size;
        final byte[] local;
        final byte[] cache=new byte[256*1024];
        long start=-1;
        int count;
        volatile boolean closed;
        volatile HttpsURLConnection active;
        Audio(String song) throws IOException {
            path="/song/"+song+"/audio";
            synchronized(Remote.this){
                local=path.equals(preparedPath)?prepared:null;
                clearPrepared();
            }
            if(local!=null){size=local.length;return;}
            HttpsURLConnection c=open(path,"HEAD",null);
            try {
                if(response(c)!=200)throw new IOException();
                size=c.getContentLengthLong();
                if(size<=0)throw new IOException();
            }finally{c.disconnect();}
        }
        private Mp3Frames frames;
        int leadMs(){return frames==null?0:frames.leadMs;}
        void prepareStream() throws IOException {
            if(local==null)frames=Mp3Frames.detect(this::readRaw,size);
        }
        public long getSize(){return frames==null?size:frames.length;}
        public synchronized int readAt(long at,byte[] dst,int offset,int len) throws IOException {
            if(frames!=null&&len>0){
                if(at<0||at>=frames.length)return -1;
                len=(int)Math.min(len,frames.length-at);
                at+=frames.offset;
            }
            return readRaw(at,dst,offset,len);
        }
        private int readRaw(long at,byte[] dst,int offset,int len) throws IOException {
            if(len==0)return 0;
            if(closed||at>=size||at<0)return -1;
            if(local!=null){
                int n=(int)Math.min(len,size-at);
                System.arraycopy(local,(int)at,dst,offset,n);
                return n;
            }
            if(start<0||at<start||at>=start+count){
                int need=(int)Math.min(cache.length,size-at);
                HttpsURLConnection c=open(path,"GET","bytes="+at+"-"+(at+need-1));
                active=c;
                try {
                    if(closed||response(c)!=206)throw new IOException();
                    count=0;
                    try(DataInputStream in=new DataInputStream(c.getInputStream())){
                        in.readFully(cache,0,need);
                    }
                    start=at;
                    count=need;
                }finally{c.disconnect();active=null;}
            }
            int pos=(int)(at-start),n=Math.min(len,count-pos);
            System.arraycopy(cache,pos,dst,offset,n);
            return n;
        }
        public void close(){closed=true;HttpsURLConnection c=active;if(c!=null)c.disconnect();}
    }
}
