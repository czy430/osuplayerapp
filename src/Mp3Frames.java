package dev.osuplayer.mobile;

import java.io.IOException;

/** A validated constant-bitrate MP3 can be addressed directly by byte rate.
 * Info TOCs quantize byte offsets to 1/256 of the file, losing seconds on long tracks.
 * Expose just the audio frames so MediaPlayer uses its CBR seeker instead. */
final class Mp3Frames {
    interface Reader { int read(long at,byte[] buffer,int offset,int length) throws IOException; }
    private static final int[] RATES={44100,48000,32000};
    private static final int[] KBPS={0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0};
    private static int word(byte[] b,int i){
        return (b[i]<<24)|((b[i+1]&255)<<16)|((b[i+2]&255)<<8)|(b[i+3]&255);
    }
    private static boolean fill(Reader r,long at,byte[] b) throws IOException {
        for(int i=0;i<b.length;){
            int n=r.read(at+i,b,i,b.length-i);
            if(n<=0)return false;
            i+=n;
        }
        return true;
    }
    static Mp3Frames detect(Reader r,long size) throws IOException {
        byte[] b=new byte[8192];
        if(size<b.length||!fill(r,0,b))return null;
        long start=0;
        if(word(b,0)>>>8==0x494433){
            if(b[3]<2||b[3]>4)return null;
            for(int i=6;i<10;i++){
                if(b[i]<0)return null;
                start=start*128+b[i];
            }
            start+=b[3]==4&&(b[5]&16)!=0?20:10;
            if(start>size-b.length||!fill(r,start,b))return null;
        }
        int h=word(b,0);
        // MPEG-1 Layer III without CRC. Leave VBR, free format and unknown headers intact.
        int rate=(h>>>10)&3, kbps=KBPS[(h>>>12)&15];
        if((h>>>16)!=0xfffb||rate==3||kbps==0)return null;
        int info=((h>>>6)&3)==3?21:36;
        if(word(b,info)!=0x496e666f||(word(b,info+4)&7)!=7)return null;
        long frames=word(b,info+8), bytes=Integer.toUnsignedLong(word(b,info+12));
        int frame=144000*kbps/RATES[rate], first=frame+((h>>>9)&1);
        if(frames<4||start+bytes>size||
            Math.abs(bytes-first-frames*144000.0*kbps/RATES[rate])>2)return null;
        int pos=first;
        for(int i=0;i<4;i++){
            int next=word(b,pos);
            if(((next^h)&0xfffefc00)!=0)return null;
            pos+=frame+((next>>>9)&1);
        }
        // Removing Info also hides the gapless tag. Keep its time origin even
        // though the native decoder sees only the raw MPEG audio frames.
        int encoder=info+116+((word(b,info+4)&8)!=0?4:0);
        int lead=0;
        if(encoder+24<=first){
            int tag=word(b,encoder);
            if(tag==0x4c414d45||tag==0x4c617663){ // LAME / Lavc
                int delay=((b[encoder+21]&255)<<4)|((b[encoder+22]&255)>>>4);
                int padding=((b[encoder+22]&15)<<8)|(b[encoder+23]&255);
                // Layer III synthesis adds 528 samples plus one alignment sample.
                if(delay>0&&delay<=3000&&padding>=529&&padding<=3000)
                    lead=Math.round((delay+529)*1000f/RATES[rate]);
            }
        }
        return new Mp3Frames(start+first,bytes-first,lead);
    }
    final long offset,length;
    final int leadMs;
    private Mp3Frames(long offset,long length,int leadMs){
        this.offset=offset;this.length=length;this.leadMs=leadMs;
    }
}
