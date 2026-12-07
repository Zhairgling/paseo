package sh.paseo.ondevice

object IrisTexteBridge {
  init {
    System.loadLibrary("iris_texte_jni")
  }

  external fun preparerDocument(markdown: String): String
}
