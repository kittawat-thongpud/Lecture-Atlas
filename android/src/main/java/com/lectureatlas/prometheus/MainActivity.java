package com.lectureatlas.prometheus;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.*;
import android.view.MotionEvent;
import android.view.WindowInsets;
import android.os.Build;
import java.io.*;
import java.util.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import org.json.*;

public final class MainActivity extends Activity {
    private static final int PICK = 1, SAVE = 2, CAMERA = 3, QUEUE = 4, WORKERS = 1, MAX_WIRE = 8388608;
    private static final String ORIGIN = BuildConfig.ORIGIN, INDEX = ORIGIN+"/index.html";
    private final ThreadPoolExecutor files = new ThreadPoolExecutor(WORKERS,WORKERS,0,TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(QUEUE));
    private RecoveryFile recovery;
    private WebView web;
    private PenBridge pens;
    private WebMessagePort port;
    private ValueCallback<Uri[]> picker;
    private int stylusButtons;
    private boolean stylus, choosingTarget;
    private String exportId;
    private File handoff;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        recovery=new RecoveryFile(getNoBackupFilesDir());
        web = new WebView(this);
        pens=new PenBridge(this,web);
        android.widget.FrameLayout viewport=new android.widget.FrameLayout(this);
        viewport.addView(web);
        setContentView(viewport);
        if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.R){
            getWindow().setDecorFitsSystemWindows(false);
            viewport.setOnApplyWindowInsetsListener((v,i)->{
                var edge=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(edge.left,edge.top,edge.right,edge.bottom);
                return WindowInsets.CONSUMED;
            });
            var controller=getWindow().getInsetsController();
            if(controller!=null){
                int light=android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(light,light);
            }
        }
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        web.setOnTouchListener((view,event)->{
            if(event.getToolType(0)==MotionEvent.TOOL_TYPE_STYLUS){
                stylus=true;stylusButtons=event.getButtonState();
            }
            return false;
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> reply,FileChooserParams params){
                if(picker!=null)picker.onReceiveValue(null);
                picker=reply;
                if(params.isCaptureEnabled()){
                    Uri u=ExportProvider.photo();
                    Intent capture=new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
                        .putExtra(android.provider.MediaStore.EXTRA_OUTPUT,u)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    try{startActivityForResult(capture,CAMERA);return true;}
                    catch(ActivityNotFoundException ignored){ /* Continue with system picker. */ }
                }
                try{
                    Intent pick=params.createIntent();
                    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                    if(pick.getType()==null||pick.getType().startsWith("."))pick.setType("*/*");
                    startActivityForResult(pick,PICK);return true;
                }
                catch(ActivityNotFoundException e){picker=null;return false;}
            }
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){
                return !INDEX.equals(req.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req){
                Uri url=req.getUrl();
                String name=url.getPath();
                if(name!=null&&url.toString().startsWith(ORIGIN+"/")&&!name.contains("..")&&!name.contains("\\")){
                    try{
                        String type=name.endsWith(".js")||name.endsWith(".mjs")?"text/javascript":
                            name.endsWith(".wasm")?"application/wasm":name.endsWith(".json")?"application/json":
                            name.endsWith(".css")?"text/css":name.endsWith(".html")?"text/html":"application/octet-stream";
                        Map<String,String> headers=new HashMap<>();
                        headers.put("Cross-Origin-Opener-Policy","same-origin");
                        headers.put("Cross-Origin-Embedder-Policy","require-corp");
                        headers.put("Cache-Control","no-store");
                        return new WebResourceResponse(type,"UTF-8",200,"OK",headers,getAssets().open(name.substring(1)));
                    }catch(IOException ignored){}
                }
                // A remote subresource may never replace the trusted app shell or its bridge.
                if(!req.isForMainFrame() && "https".equals(url.getScheme()) && !url.toString().startsWith(ORIGIN+"/"))return null;
                return new WebResourceResponse("text/plain","UTF-8",404,"Missing",null,null);
            }
            @Override public void onPageFinished(WebView view,String url){
                if(!INDEX.equals(url))return;
                if(port!=null)port.close();
                WebMessagePort[] pair=view.createWebMessageChannel();
                port=pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
                    @Override public void onMessage(WebMessagePort sender,WebMessage e){
                        if(sender!=port)return;
                        try{handle(sender,e.getData());}
                        catch(Exception ex){android.util.Log.e("Atlas","Bridge error",ex);}
                    }
                });
                pens.update();
                view.postWebMessage(new WebMessage("atlas-port",new WebMessagePort[]{pair[1]}),Uri.parse(ORIGIN));
            }
        });
        web.loadUrl(INDEX);
    }
    private void send(WebMessagePort sender,JSONObject reply,String state,String data){
        if(sender!=port)return;
        try{
            reply.put("status",state);
            if(data!=null)reply.put("data",data);
            sender.postMessage(new WebMessage(reply.toString()));
        }catch(JSONException ex){throw new IllegalStateException(ex);}
    }
    private void handle(WebMessagePort sender,String wire)throws Exception{
        if(wire==null||wire.length()>MAX_WIRE)return;
        JSONObject q=new JSONObject(wire);
        if(q.getInt("protocol")!=BuildConfig.PROTOCOL)return;
        JSONObject reply=new JSONObject(q,new String[]{"session","requestId","generation","op","seq","protocol"});
        String op=q.getString("op");
        JSONObject payload=q.optJSONObject("payload");
        String result="";
        switch(op){
            case "capabilities":result="android";break;
            case "pen":result=new JSONObject().put("stylus",stylus).put("buttons",stylusButtons).toString();break;
            case "metrics":result=new JSONObject().put("heap",Runtime.getRuntime().totalMemory()-Runtime.getRuntime().freeMemory()).toString();break;
            case "clipboard.read":
            case "clipboard.write":
                if(!"text/plain".equals(payload.getString("mime"))){send(sender,reply,"unsupported",null);return;}
                ClipboardManager cb=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
                if(op.equals("clipboard.read")){
                    ClipData clip=cb.getPrimaryClip();
                    if(clip!=null&&clip.getItemCount()>0&&clip.getItemAt(0).getText()!=null)result=clip.getItemAt(0).getText().toString();
                }else cb.setPrimaryClip(ClipData.newPlainText(getTitle(),payload.getString("text")));
                break;
            case "file.recovery":
                files.execute(()->{
                    try{
                        String chunk=recovery.handle(payload,MAX_WIRE);
                        runOnUiThread(()->send(sender,reply,"ok",chunk));
                    }catch(Exception ex){runOnUiThread(()->send(sender,reply,"cancelled",null));}
                });return;
            case "file.export":
                if(payload.has("offset")){exportPart(sender,reply,payload);return;}
                String body=payload.getString("content");
                files.execute(()->{
                    try{
                        File dir=new File(getFilesDir(),"exports");
                        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException();
                        File output=new File(dir,"Canvas.png");
                        try(OutputStream stream=new FileOutputStream(output)){stream.write(Base64.decode(body,Base64.DEFAULT));}
                        runOnUiThread(()->{
                            if(port!=sender)return;
                            Uri uri=ExportProvider.uri();
                            Intent share=new Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM,uri);
                            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(Intent.createChooser(share,"Export canvas"));
                            send(sender,reply,"ok",uri.toString());
                        });
                    }catch(Exception ex){runOnUiThread(()->send(sender,reply,"cancelled",null));}
                });return;
            case "print":
                ((PrintManager)getSystemService(PRINT_SERVICE)).print(getTitle().toString(),web.createPrintDocumentAdapter(getTitle().toString()),null);
                break;
            default:send(sender,reply,"unsupported",null);return;
        }
        send(sender,reply,"ok",result);
    }
    private void exportPart(WebMessagePort sender, JSONObject reply, JSONObject part)throws Exception{
        if(choosingTarget){send(sender,reply,"cancelled",null);return;}
        final long offset=part.getLong("offset");
        final String id=part.getString("id");
        files.execute(()->{
            try{
                File temp=new File(getCacheDir(),"document.partial");
                if(offset==0)exportId=id;
                else if(!id.equals(exportId)||offset!=temp.length())throw new IOException("Unexpected chunk");
                byte[] bytes=Base64.decode(part.getString("content"),Base64.DEFAULT);
                try(OutputStream stream=new FileOutputStream(temp,offset!=0)){stream.write(bytes);}
                runOnUiThread(()->{
                    if(port!=sender)return;
                    try{
                        if(part.optBoolean("last")){
                            handoff=temp;choosingTarget=true;
                            Intent target=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                                .setType(part.optString("mime")).putExtra(Intent.EXTRA_TITLE,part.optString("name"));
                            startActivityForResult(target,SAVE);
                        }
                        send(sender,reply,"ok",null);
                    }catch(ActivityNotFoundException ex){choosingTarget=false;send(sender,reply,"unsupported",null);}
                });
            }catch(Exception ex){runOnUiThread(()->send(sender,reply,"cancelled",null));}
        });
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("document.querySelector('dialog:modal,#desk.drawer')||!document.querySelector('#lookup')||document.querySelector('[data-do=parent]') ? (window.dispatchEvent(new Event('atlas-back')),true):false",
            used->{if("false".equals(used))moveTaskToBack(true);});
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==SAVE&&handoff!=null){
            final File src=handoff;
            final Uri target=result==RESULT_OK&&data!=null?data.getData():null;
            handoff=null;
            files.execute(()->{
                try{
                    if(target!=null){
                        try(InputStream in=new FileInputStream(src);OutputStream out=getContentResolver().openOutputStream(target)){
                            if(out==null)throw new IOException();
                            byte[] block=new byte[64*1024];int n;
                            while((n=in.read(block))!=-1)out.write(block,0,n);
                        }
                    }
                }catch(IOException|SecurityException ex){
                    runOnUiThread(()->android.widget.Toast.makeText(this,"Export failed",android.widget.Toast.LENGTH_LONG).show());
                }finally{src.delete();runOnUiThread(()->choosingTarget=false);}
            });
        }
        if(code==CAMERA&&picker!=null){
            picker.onReceiveValue(result==RESULT_OK?new Uri[]{ExportProvider.photo()}:null);picker=null;
        }
        if(code==PICK&&picker!=null){
            if(result==RESULT_OK&&data!=null&&data.getClipData()!=null){
                ClipData clips=data.getClipData();
                Uri[] selected=new Uri[clips.getItemCount()];
                for(int index=0;index<selected.length;index++)selected[index]=clips.getItemAt(index).getUri();
                picker.onReceiveValue(selected);
            }else picker.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));
            picker=null;
        }
    }
    @Override public boolean dispatchKeyEvent(android.view.KeyEvent event){return (pens!=null&&pens.key(event))||super.dispatchKeyEvent(event);}
    @Override protected void onPause(){pens.stop();web.onPause();super.onPause();}
    @Override protected void onResume(){super.onResume();web.onResume();pens.start();}
    @Override protected void onDestroy(){
        if(port!=null){port.close();port=null;}
        if(picker!=null)picker.onReceiveValue(null);
        files.shutdownNow();web.destroy();super.onDestroy();
    }
}
