package dev.osuplayer.mobile;

import java.util.ArrayDeque;
import java.util.concurrent.ThreadLocalRandom;

final class PlayOrder {
    int mode;
    private final ArrayDeque<Integer> history=new ArrayDeque<>();
    void reset(){history.clear();}
    boolean repeat(int count){return mode==1||count==1;}
    int step(int index,int count,int delta){
        if(mode!=2||count<2)return (index+delta+count)%count;
        if(delta<0&&!history.isEmpty())return history.removeLast();
        if(history.size()>=256)history.removeFirst();
        history.addLast(index);
        return (index+ThreadLocalRandom.current().nextInt(1,count))%count;
    }
}
