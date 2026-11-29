package com.rotamestre

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import org.maplibre.android.MapLibre
import org.maplibre.android.module.http.HttpRequestUtil

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(TelaAcesaPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    configurarRedeDoMapa()
    loadReactNative(this)
  }

  // Regras do OpenFreeMap para downloads offline: no máximo 4 requisições em paralelo e User-Agent próprio.
  private fun configurarRedeDoMapa() {
    val despachante = Dispatcher().apply {
      maxRequests = 4
      maxRequestsPerHost = 4
    }
    val cliente = OkHttpClient.Builder()
      .dispatcher(despachante)
      .addInterceptor { cadeia ->
        cadeia.proceed(
          cadeia.request().newBuilder().header("User-Agent", "RotaMestre/1.0 (projeto academico; Android)").build()
        )
      }
      .build()
    // O MapLibre precisa estar inicializado antes de trocar o cliente HTTP.
    MapLibre.getInstance(this)
    HttpRequestUtil.setOkHttpClient(cliente)
  }
}
