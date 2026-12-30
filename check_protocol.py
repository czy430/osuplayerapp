"""Exercise the APK's HTTPS + seek implementation against the sibling desktop server."""
import asyncio
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

here = Path(__file__).resolve().parent
desktop = here.parent/'osu!player'
if not desktop.is_dir():
    desktop = here.parent/'osuplayer'
sys.path.insert(0, str(desktop))
from backend import library, mobile

java = """
package dev.osuplayer.mobile;
public class Probe {
    public static void main(String[] args)throws Exception {
        PlayOrder order=new PlayOrder();
        if(order.step(2,3,1)!=0||order.step(0,3,-1)!=2||order.repeat(3))throw new AssertionError("list");
        order.mode=1;
        if(!order.repeat(3)||order.step(0,3,1)!=1)throw new AssertionError("single");
        order.mode=2;
        for(int i=0;i<200;i++){
            int next=order.step(0,3,1);
            if(next<=0||next>2||order.step(next,3,-1)!=0)throw new AssertionError("shuffle");
        }
        if(!order.repeat(1)||order.step(0,1,1)!=0)throw new AssertionError("one song");
        Remote wrong=new Remote(args[0],"0000000000000000",Remote.token());
        try {wrong.check(true);throw new AssertionError("wrong fingerprint accepted");}
        catch(javax.net.ssl.SSLException expected){}
        Remote r=new Remote(args[0],args[1],Remote.token());
        if(r.check(true)!=202)throw new AssertionError("no request");
        System.out.println(r.id);
        System.in.read();
        Remote saved=new Remote(args[0],r.pin,r.token);
        if(saved.check(false)!=200)throw new AssertionError("not approved");
        try(java.io.InputStream dataStream=Remote.webStream(saved.open("/song/sample/audio","GET","bytes=900000-"))){
            if(dataStream.skip(900000)!=900000 || dataStream.read()!=(900000&255))throw new AssertionError("double skip");
            if(dataStream.skip(2)!=2||dataStream.read()!=(900003&255))throw new AssertionError("relative skip");
        }
        VisualCache cache=new VisualCache(new java.io.File(args[2]));
        String media="/media/"+args[3]+"/";
        cache.serve(saved,media,null,true);
        if(cache.size(false)<1024000)throw new AssertionError("preload");
        try(java.io.InputStream stream=cache.serve(saved,media,"bytes=1030-1034",false).data){
            if(stream.skip(1030)!=1030||stream.read()!=6||stream.readAllBytes().length!=4)throw new AssertionError("range");
        }
        if(cache.size(true)!=0)throw new AssertionError("clear");
        byte[] data=new byte[8192];
        String path="/song/sample/audio";
        var connection=saved.open(path,"GET",null);
        byte[] track=saved.prepareSong(path,connection);
        connection.disconnect();
        try(Remote.Audio cached=saved.new Audio("sample")){
            if(cached.local!=track||cached.getSize()!=1024000)throw new AssertionError("handoff");
        }
        try(Remote.Audio song=saved.new Audio("sample")){
            if(song.local!=null)throw new AssertionError("stale cache");
            for(int pos:new int[]{0,250000,570000,600,710000,900000}){
                int count=song.readAt(pos,data,0,data.length);
                if(count<=0)throw new AssertionError();
                for(int j=0;j<count;j++)if(data[j]!=(byte)(pos+j))throw new AssertionError();
            }
        }
        System.out.println("ORDER PIN PAIR RECONNECT RANGE CACHE PASS");
    }
}
"""
async def run():
    with TemporaryDirectory() as tmp:
        d=Path(tmp)
        (d/'Build.java').write_text('package android.os; public class Build {public static String MODEL="Probe";}')
        (d/'MediaDataSource.java').write_text('package android.media; public abstract class MediaDataSource implements java.io.Closeable {}')
        (d/'WebResourceResponse.java').write_text('''package android.webkit;
public class WebResourceResponse {
 public java.io.InputStream data;
 public WebResourceResponse(String type,String charset,java.io.InputStream in){data=in;}
 public WebResourceResponse(String type,String charset,int status,String msg,java.util.Map<String,String> headers,java.io.InputStream in){data=in;}
}''')
        (d/'Probe.java').write_text(java)
        subprocess.run(['javac','-encoding','UTF-8','-d',tmp,str(here/'src/Remote.java'),
                        str(here/'src/VisualCache.java'),str(here/'src/PlayOrder.java'),'WebResourceResponse.java','Build.java','MediaDataSource.java','Probe.java'],cwd=tmp,check=True)
        audio=d/'sample.mp3'
        audio.write_bytes(bytes(range(256))*4000)
        index=d/'index.js'
        index.write_text('window.osuLibrary='+json.dumps(dict(songs=[dict(id='sample',audio=audio.as_uri())])))
        with patch.multiple(library,CACHE=d,INDEX=index,ROOT_REAL=d.resolve()):
            service=mobile.Mobile()
            service.directory.mkdir()
            await service.start('127.0.0.1',0)
            try:
                video=d/'sample.mp4'
                video.write_bytes(audio.read_bytes())
                key=service.link(video.as_uri(),'video').split('/')[2]
                port=service.runner.addresses[0][1]
                p=await asyncio.create_subprocess_exec('java','-cp',tmp,'dev.osuplayer.mobile.Probe',
                    '127.0.0.1:'+str(port),service.pin,tmp,key,stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE)
                code=(await p.stdout.readline()).decode().strip()
                key=service.status()['pending'][0]['id']
                assert key.startswith(code) and len(code)==8
                await service.command(json.dumps(dict(action='approve',id=key)))
                out,_=await p.communicate(b'y\n')
                print(out.decode())
                assert p.returncode==0
            finally:
                await service.stop()
asyncio.run(asyncio.wait_for(run(),35))
