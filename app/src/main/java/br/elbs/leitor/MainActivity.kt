package br.elbs.leitor

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.print.PrintAttributes
import android.print.PrintManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import java.io.File

/**
 * ELBS — leitor de cartões-resposta.
 * A tela é a mesma do leitor da Central de Avaliações (assets/leitor), aberta num WebView.
 * O app lê os cartões pela câmera, guarda as provas para usar sem rede e envia as notas
 * para o computador da escola (http://IP:5000) quando estiver no mesmo Wi-Fi.
 */
class MainActivity : ComponentActivity() {

    private lateinit var web: WebView
    private val carregadorAssets by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }
    private var pedidoCamera: PermissionRequest? = null
    private var retornoArquivos: ValueCallback<Array<Uri>>? = null
    private var fotoCamera: Uri? = null

    private val pedirPermissao = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        val p = pedidoCamera
        pedidoCamera = null
        if (p != null) {
            if (ok) p.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else p.deny()
        }
        if (!ok) Toast.makeText(this, "Sem permissão da câmera. Use \"Ler fotos\" ou libere nas configurações.", Toast.LENGTH_LONG).show()
    }

    private val escolherArquivos = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val cb = retornoArquivos
        retornoArquivos = null
        if (cb == null) return@registerForActivityResult
        val uris = mutableListOf<Uri>()
        val dados = res.data
        if (res.resultCode == RESULT_OK) {
            val clip = dados?.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri)
            } else if (dados?.data != null) {
                uris.add(dados.data!!)
            } else {
                fotoCamera?.let { uris.add(it) }
            }
        }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        setContentView(web)

        val assets = carregadorAssets

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW   // página local -> PC da escola por http
            allowFileAccess = false
            setSupportZoom(false)
        }
        web.addJavascriptInterface(Ponte(), "AndroidLeitor")

        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assets.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                if (u.host == "appassets.androidplatform.net") return false
                // links externos (ex.: ajuda) abrem no navegador
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, u)) }
                return true
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (!request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                        request.deny(); return@runOnUiThread
                    }
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                    } else {
                        pedidoCamera = request
                        pedirPermissao.launch(Manifest.permission.CAMERA)
                    }
                }
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                retornoArquivos?.onReceiveValue(null)
                retornoArquivos = callback
                val galeria = Intent(Intent.ACTION_GET_CONTENT).apply {
                    type = "image/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                }
                val extras = mutableListOf<Intent>()
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    runCatching {
                        val pasta = File(cacheDir, "fotos").apply { mkdirs() }
                        val arq = File(pasta, "cartao_${System.currentTimeMillis()}.jpg")
                        val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", arq)
                        fotoCamera = uri
                        extras.add(Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                            putExtra(MediaStore.EXTRA_OUTPUT, uri)
                            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                        })
                    }
                }
                val escolha = Intent.createChooser(galeria, "Foto do cartão-resposta").apply {
                    if (extras.isNotEmpty()) putExtra(Intent.EXTRA_INITIAL_INTENTS, extras.toTypedArray())
                }
                return try {
                    escolherArquivos.launch(escolha); true
                } catch (e: Exception) {
                    retornoArquivos = null; false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            pedirPermissao.launch(Manifest.permission.CAMERA)
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl("https://appassets.androidplatform.net/assets/leitor/elbs.html")
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    /** Funções que a página chama: window.AndroidLeitor.salvarArquivo(nome, conteudo). */
    private var webImpressao: WebView? = null

    inner class Ponte {
        /** Imprime (ou salva em PDF) a folha de cartões montada pelo app. */
        @JavascriptInterface
        fun imprimir(html: String, nome: String) {
            runOnUiThread {
                val w = WebView(this@MainActivity)
                webImpressao = w
                w.settings.allowFileAccess = false
                w.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                        carregadorAssets.shouldInterceptRequest(request.url)
                    override fun onPageFinished(view: WebView, url: String?) {
                        val pm = getSystemService(PRINT_SERVICE) as PrintManager
                        val titulo = nome.ifBlank { "Cartões ELBS" }
                        pm.print(titulo, view.createPrintDocumentAdapter(titulo),
                            PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                .setMinMargins(PrintAttributes.Margins.NO_MARGINS).build())
                    }
                }
                w.loadDataWithBaseURL("https://appassets.androidplatform.net/assets/leitor/", html, "text/html", "utf-8", null)
            }
        }

        @JavascriptInterface
        fun salvarArquivo(nome: String, conteudo: String) {
            val seguro = nome.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "leituras.csv" }
            val ok = runCatching {
                val bytes = conteudo.toByteArray(Charsets.UTF_8)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val valores = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, seguro)
                        put(MediaStore.Downloads.MIME_TYPE, "text/csv")
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/ELBS")
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, valores)
                        ?: error("sem acesso")
                    contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
                } else {
                    val pasta = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "ELBS").apply { mkdirs() }
                    File(pasta, seguro).writeBytes(bytes)
                }
            }.isSuccess
            runOnUiThread {
                Toast.makeText(this@MainActivity,
                    if (ok) "Arquivo salvo em Downloads/ELBS/$seguro" else "Não consegui salvar o arquivo.",
                    Toast.LENGTH_LONG).show()
            }
        }

        @JavascriptInterface
        fun versao(): String = "1.1.0"
    }
}
