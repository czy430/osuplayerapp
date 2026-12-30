package dev.osuplayer.mobile;

import android.webkit.WebResourceResponse;
import java.io.*;
import java.util.*;
import java.security.MessageDigest;
import javax.net.ssl.HttpsURLConnection;

// Private to this installation and paired server. Each file is published atomically.
final class VisualCache {
    private final File dir;
    private volatile int generation;
    private static final long LIMIT=1536L<<20;
    private long used=-1;
    VisualCache(File root){
        dir=new File(root,"visual-v1");dir.mkdirs();
    }
    synchronized void cancel(){generation++;}
    synchronized long size(boolean clear){
        if(clear)generation++;
        File[] files=dir.listFiles();
        long bytes=0;
        if(files!=null)for(File f:files){
            if(f.getName().endsWith(".part")&&!clear){
                if(f.lastModified()<System.currentTimeMillis()-86400000)f.delete();
                continue;
            }
            if(!clear||!f.delete())bytes+=f.length();
        }
        used=bytes;
        return bytes;
    }
    private synchronized void publish(File tmp,File dest,int version)throws IOException{
        if(version!=generation)throw new IOException();
        if(dest.exists())return;
        if(used<0)size(false);
        long excess=used+tmp.length()-LIMIT;
        if(excess>0){
            File[] files=dir.listFiles((d,n)->n.endsWith(".data"));
            if(files!=null){
                Arrays.sort(files,Comparator.comparingLong(File::lastModified));
                for(File f:files){
                    if(excess<=0)break;
                    long length=f.length();
                    if(f.delete()){excess-=length;used-=length;}
                }
            }
        }
        if(!tmp.renameTo(dest))throw new IOException();
        used+=dest.length();
    }
    private void download(Remote server,String path,File dest)throws Exception{
        int version=generation;
        dir.mkdirs();
        File tmp=File.createTempFile("load",".part",dir);
        HttpsURLConnection c=server.open(path,"GET",null);
        try{
            if(server.response(c)!=200)throw new IOException();
            long expected=c.getContentLengthLong();
            if(expected>LIMIT||expected>dir.getUsableSpace()-(48L<<20))throw new IOException();
            long count=0;
            try(InputStream in=c.getInputStream();DataOutputStream out=new DataOutputStream(new FileOutputStream(tmp))){
                out.writeUTF(c.getContentType().split(";")[0]);
                byte[] buf=new byte[65536];
                for(int n;(n=in.read(buf))!=-1;){
                    count+=n;
                    if(count>LIMIT||generation!=version||server.revoked)throw new IOException();
                    out.write(buf,0,n);
                }
            }
            if(count==0||(expected>=0&&count!=expected))throw new EOFException();
            publish(tmp,dest,version);
        }finally{tmp.delete();c.disconnect();}
    }
    WebResourceResponse serve(Remote server,String path,String range,boolean warm)throws Exception{
        if(server.revoked||server.pin.length()!=64)throw new IOException();
        String key=Remote.hex(MessageDigest.getInstance("SHA-256").digest((server.pin+server.id+path).getBytes("UTF-8")));
        File file=new File(dir,key+".data");
        if(!file.exists())download(server,path,file);
        if(server.revoked)throw new IOException();
        file.setLastModified(System.currentTimeMillis());
        if(warm)return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
        FileInputStream input=new FileInputStream(file);
        try{
            String type=new DataInputStream(input).readUTF();
            long header=input.getChannel().position(),size=input.getChannel().size()-header;
            long first=0,last=size-1;
            if(range!=null){
                if(!range.matches("bytes=[0-9]*-[0-9]*"))throw new IOException();
                String[] parts=range.substring(6).split("-",-1);
                if(parts[0].isEmpty())first=Math.max(0,size-Long.parseLong(parts[1]));
                else{
                    first=Long.parseLong(parts[0]);
                    if(!parts[1].isEmpty())last=Math.min(last,Long.parseLong(parts[1]));
                }
                if(first>last)throw new IOException();
            }
            input.getChannel().position(header+first);
            Map<String,String> headers=new HashMap<>();
            headers.put("Cache-Control","no-store");
            headers.put("X-Content-Type-Options","nosniff");
            headers.put("Accept-Ranges","bytes");
            headers.put("Content-Length",Long.toString(last-first+1));
            if(range!=null)headers.put("Content-Range","bytes "+first+"-"+last+"/"+size);
            final long length=last-first+1;
            InputStream bounded=new FilterInputStream(input){
                long left=length;
                public int read()throws IOException{
                    if(left<=0)return -1;
                    left--;return super.read();
                }
                public int read(byte[] b,int off,int len)throws IOException{
                    if(left<=0)return -1;
                    int n=super.read(b,off,(int)Math.min(left,len));
                    if(n>0)left-=n;
                    return n;
                }
                public long skip(long n)throws IOException{
                    long skipped=super.skip(Math.min(n,left));left-=skipped;return skipped;
                }
            };
            return new WebResourceResponse(type,null,range==null?200:206,range==null?"OK":"Partial Content",
                headers,Remote.positioned(bounded,first,null));
        }catch(Exception e){input.close();throw e;}
    }
}
