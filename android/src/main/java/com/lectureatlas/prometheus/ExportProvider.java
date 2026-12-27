package com.lectureatlas.prometheus;

import java.io.File;
import java.io.FileNotFoundException;
import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

public final class ExportProvider extends ContentProvider {
    private static final String NAME="Canvas.png";
    static Uri uri(){return Uri.parse("content://"+BuildConfig.APPLICATION_ID+".clipboard/"+NAME);}
    static Uri photo(){return Uri.parse("content://"+BuildConfig.APPLICATION_ID+".clipboard/camera.jpg");}
    private File file(Uri u){
        if(photo().equals(u))return new File(getContext().getCacheDir(),"camera.jpg");
        if(!uri().equals(u))throw new IllegalArgumentException("Unknown export");
        return new File(getContext().getFilesDir(),"exports/"+NAME);
    }
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri u){return photo().equals(u)?"image/jpeg":uri().equals(u)?"image/png":null;}
    @Override public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{
        if(photo().equals(u)&&("w".equals(mode)||"rw".equals(mode)||"wt".equals(mode)))return ParcelFileDescriptor.open(file(u),
            ParcelFileDescriptor.MODE_CREATE|ParcelFileDescriptor.MODE_TRUNCATE|ParcelFileDescriptor.MODE_READ_WRITE);
        if(!"r".equals(mode))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file(u),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri u,String[] fields,String selection,String[] args,String sort){
        File f=file(u);
        String[] columns=fields==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:fields;
        if(columns.length>2)throw new IllegalArgumentException("Unknown projection");
        MatrixCursor c=new MatrixCursor(columns,1);
        MatrixCursor.RowBuilder row=c.newRow();
        for(String col:columns)row.add(OpenableColumns.DISPLAY_NAME.equals(col)?f.getName():OpenableColumns.SIZE.equals(col)?f.length():null);
        return c;
    }
    @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] args){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] args){throw new UnsupportedOperationException();}
}
