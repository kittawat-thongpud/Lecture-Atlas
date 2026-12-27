package com.lectureatlas.prometheus;

import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/** Independent checkpoint outside the WebView origin. Runs on the serial file executor. */
final class RecoveryFile {
    private final File last, stage;
    private String writer;
    RecoveryFile(File dir) {
        last=new File(dir,"last.prometheus");
        stage=new File(dir,"pending.prometheus");
    }
    String handle(JSONObject q,int maxChunk) throws Exception {
        String action=q.getString("action");
        if ("size".equals(action)) return Long.toString(last.length());
        long offset=q.getLong("offset");
        if ("read".equals(action)) {
            int size=q.getInt("size");
            if (size<=0 || size>maxChunk || offset<0 || offset>last.length()-size) throw new IOException();
            try (RandomAccessFile input=new RandomAccessFile(last,"r")) {
                input.seek(offset);
                byte[] chunk=new byte[size];
                input.readFully(chunk);
                return Base64.encodeToString(chunk,Base64.NO_WRAP);
            }
        }
        if (!"write".equals(action)) throw new IOException();
        String id=q.getString("id");
        byte[] bytes=Base64.decode(q.getString("content"),Base64.DEFAULT);
        if (bytes.length==0 || bytes.length>maxChunk || offset<0) throw new IOException();
        if(offset==0)writer=id;
        if(!id.equals(writer) || (offset!=0 && stage.length()!=offset)) throw new IOException();
        boolean finish=q.getBoolean("last");
        try(FileOutputStream stream=new FileOutputStream(stage,offset!=0)){
            stream.write(bytes);
            if(finish)stream.getFD().sync();
        }
        if(finish) {
            Files.move(stage.toPath(),last.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
            writer=null;
        }
        return "";
    }
}
