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
            song.prepareStream();
            if(song.getSize()!=1024000)throw new AssertionError("unknown format");
            if(song.local!=null)throw new AssertionError("stale cache");
            for(int pos:new int[]{0,250000,570000,600,710000,900000}){
                int count=song.readAt(pos,data,0,data.length);
                if(count<=0)throw new AssertionError();
                for(int j=0;j<count;j++)if(data[j]!=(byte)(pos+j))throw new AssertionError();
            }
        }
        // A large ID3 tag and a coarse Info TOC must not affect CBR seeking.
        try(Remote.Audio song=saved.new Audio("cbr")){
            song.prepareStream();
            if(song.leadMs()!=23||song.getSize()!=384*2000)throw new AssertionError("CBR length");
            for(int pos:new int[]{0,160000,480000,160000,900,767990}){
                int n=song.readAt(pos,data,0,data.length);
                if(n<=0||pos+n>song.getSize())throw new AssertionError("CBR bounds");
                for(int j=0;j<n;j++){
                    int at=pos+j;
                    if(at%384>=4&&data[j]!=(byte)at)throw new AssertionError("CBR offset");
                }
            }
            if(song.readAt(song.getSize(),data,0,1)!=-1)throw new AssertionError("CBR EOF");
        }
        for(String id:new String[]{"lavc","untagged","invalid"}){
            try(Remote.Audio song=saved.new Audio(id)){
                song.prepareStream();
                int expected=id.equals("lavc")?25:0;
                if(song.leadMs()!=expected||song.getSize()==song.size)
                    throw new AssertionError("MP3 gapless metadata "+id);
            }
        }
        for(String id:new String[]{"xing","broken","variable"}){
            try(Remote.Audio song=saved.new Audio(id)){
                song.prepareStream();
                if(song.leadMs()!=0||song.getSize()!=song.size)throw new AssertionError("unexpected CBR "+id);
            }
        }
        System.out.println("ORDER PIN PAIR RECONNECT RANGE CACHE MP3 PASS");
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
        subprocess.run(['javac','-encoding','UTF-8','-d',tmp,str(here/'src/Remote.java'),str(here/'src/Mp3Frames.java'),
                        str(here/'src/VisualCache.java'),str(here/'src/PlayOrder.java'),'WebResourceResponse.java','Build.java','MediaDataSource.java','Probe.java'],cwd=tmp,check=True)
        audio=d/'sample.mp3'
        audio.write_bytes(bytes(range(256))*4000)
        index=d/'index.js'
        songs=[dict(id='sample',audio=audio.as_uri())]
        # 48 kHz MPEG-1 Layer III at 128 kbps. No copyrighted fixtures.
        import struct
        head=bytes.fromhex('fffb9400')
        payload=bytearray(bytes(range(256))*3000)
        for at in range(0,len(payload),384):
            payload[at:at+4]=head
        for name in ('cbr','xing','broken','variable','lavc','untagged','invalid'):
            header=bytearray(384)
            header[:4]=head
            struct.pack_into('>4sIII',header,36,b'Xing' if name=='xing' else b'Info',
                             15,2000,384*2001+(100 if name=='broken' else 0))
            # LAME-compatible extension follows the optional quality field.
            header[156:160]=b'LAME'
            header[177:180]=bytes.fromhex('240240')  # 576 sample encoder delay and padding
            body=payload.copy()
            if name=='untagged':
                header[156:160]=bytes(4)
            if name=='invalid':
                header[177:180]=bytes.fromhex('ffffff')
            if name=='lavc':
                # 44.1 kHz, 192 kbps, padded frames, no quality field.
                frame=bytes.fromhex('fffbb044')
                header=bytearray(626)
                header[:4]=frame
                size=round(2000*144000*192/44100)
                struct.pack_into('>4sIII',header,36,b'Info',7,2000,size+626)
                header[152:156]=b'Lavc'
                header[173:176]=bytes.fromhex('24024b')
                body=bytearray(size)
                for j in range(2000):
                    at=round(j*144000*192/44100)
                    body[at:at+4]=frame
                    if round((j+1)*144000*192/44100)-at==627:
                        body[at+2]|=2
            if name=='variable':
                body[386]=0xb4
            track=d/(name+'.mp3')
            tag=b'ID3'+bytes([4,0,0,0,16,0,0])+bytes(262144)
            track.write_bytes(tag+header+body+bytes(128))
            songs.append(dict(id=name,audio=track.as_uri()))
        index.write_text('window.osuLibrary='+json.dumps(dict(songs=songs)))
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
