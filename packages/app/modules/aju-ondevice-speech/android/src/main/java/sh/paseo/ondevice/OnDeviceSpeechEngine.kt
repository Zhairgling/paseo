package sh.paseo.ondevice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.PlaybackParams
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsPocketModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import com.k2fsa.sherpa.onnx.WaveData
import com.k2fsa.sherpa.onnx.WaveReader
import java.io.File
import kotlin.concurrent.thread
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.TimeUnit
import java.util.concurrent.ArrayBlockingQueue
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.roundToInt

internal class OnDeviceSpeechEngine(
  private val context: Context,
  private val emitAsrPartial: (String) -> Unit,
  private val emitTtsState: (String) -> Unit,
) {
  private val asrLock = Any()
  private val ttsLock = Any()

  @Volatile private var asrRecognizer: OfflineRecognizer? = null
  @Volatile private var asrVad: Vad? = null
  @Volatile private var pocketTts: OfflineTts? = null
  @Volatile private var supertonicTts: OfflineTts? = null

  private val voiceWaveCache = ConcurrentHashMap<String, WaveData>()

  // Sequential ASR chunk decoder so VAD segments are decoded in chronological order
  private val asrExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private var vadRemainder = FloatArray(0)
  private val fallbackRawSamples = ArrayList<Float>(16_000 * 30)
  private val decodedSegments = ArrayList<String>()
  private val pendingFutures = ArrayList<Future<*>>()
  private var lastFinalizedSampleCount = 0
  private var lastLiveDecodeMs = 0L
  private var lastLiveDecodedSampleCount = 0
  private val livePreviewInFlight = AtomicBoolean(false)
  @Volatile private var asrActive = false

  // Streaming AudioTrack + cancellation token for TTS
  private val ttsGenerationId = AtomicLong(0L)
  @Volatile private var activeAudioTrack: AudioTrack? = null
  @Volatile private var activeAirConn: HttpURLConnection? = null
  @Volatile private var activeAirInput: InputStream? = null
  private val disconnectExecutor: ExecutorService = Executors.newCachedThreadPool()

  fun preloadModel(modelId: String) {
    when (modelId) {
      OnDeviceSpeechCatalog.MODEL_ASR_PARAKEET_V3 -> synchronized(asrLock) { ensureAsrLoaded() }
      OnDeviceSpeechCatalog.MODEL_TTS_POCKET_FR -> synchronized(ttsLock) { warmUpPocket() }
      OnDeviceSpeechCatalog.MODEL_TTS_SUPERTONIC_3 -> synchronized(ttsLock) { ensureSupertonicLoaded() }
      else -> throw IllegalArgumentException("Modèle inconnu: $modelId")
    }
  }

  fun releaseModel(modelId: String) {
    when (modelId) {
      OnDeviceSpeechCatalog.MODEL_ASR_PARAKEET_V3 -> synchronized(asrLock) {
        asrActive = false
        asrVad?.release()
        asrVad = null
        asrRecognizer?.release()
        asrRecognizer = null
      }
      OnDeviceSpeechCatalog.MODEL_TTS_POCKET_FR -> synchronized(ttsLock) {
        pocketTts?.release()
        pocketTts = null
        voiceWaveCache.clear()
      }
      OnDeviceSpeechCatalog.MODEL_TTS_SUPERTONIC_3 -> synchronized(ttsLock) {
        supertonicTts?.release()
        supertonicTts = null
      }
    }
  }

  fun releaseAll() {
    stopSpeaking()
    releaseModel(OnDeviceSpeechCatalog.MODEL_ASR_PARAKEET_V3)
    releaseModel(OnDeviceSpeechCatalog.MODEL_TTS_POCKET_FR)
    releaseModel(OnDeviceSpeechCatalog.MODEL_TTS_SUPERTONIC_3)
    asrExecutor.shutdownNow()
    disconnectExecutor.shutdownNow()
  }

  // -------------------------------------------------------------------------
  // ASR (Parakeet-TDT-0.6B-v3 + Silero VAD v5)
  // -------------------------------------------------------------------------

  private fun ensureAsrLoaded() {
    if (!OnDeviceSpeechCatalog.isModelReady(context, OnDeviceSpeechCatalog.MODEL_ASR_PARAKEET_V3)) {
      throw IllegalStateException("Modèle ASR Parakeet v3 non installé")
    }
    val dir = OnDeviceSpeechCatalog.modelDir(context, OnDeviceSpeechCatalog.MODEL_ASR_PARAKEET_V3).absolutePath
    if (asrRecognizer == null) {
      val config = OfflineRecognizerConfig(
        featConfig = FeatureConfig(sampleRate = 16_000, featureDim = 80),
        modelConfig = OfflineModelConfig(
          transducer = OfflineTransducerModelConfig(
            encoder = "$dir/encoder.int8.onnx",
            decoder = "$dir/decoder.int8.onnx",
            joiner = "$dir/joiner.int8.onnx",
          ),
          tokens = "$dir/tokens.txt",
          modelType = "nemo_transducer",
          numThreads = 4,
          provider = "cpu",
          debug = false,
        ),
        decodingMethod = "greedy_search",
      )
      asrRecognizer = OfflineRecognizer(config = config)
    }
    if (asrVad == null) {
      val vadConfig = VadModelConfig(
        sileroVadModelConfig = SileroVadModelConfig(
          model = "$dir/silero_vad_v5.onnx",
          threshold = 0.25f,
          minSilenceDuration = 0.55f,
          minSpeechDuration = 0.08f,
          windowSize = 512,
          maxSpeechDuration = 28.0f,
        ),
        sampleRate = 16_000,
        numThreads = 1,
        provider = "cpu",
        debug = false,
      )
      asrVad = Vad(config = vadConfig)
    }
  }

  fun startAsrSession() {
    synchronized(asrLock) {
      ensureAsrLoaded()
      asrVad?.reset()
      vadRemainder = FloatArray(0)
      fallbackRawSamples.clear()
      decodedSegments.clear()
      pendingFutures.clear()
      lastFinalizedSampleCount = 0
      lastLiveDecodeMs = 0L
      lastLiveDecodedSampleCount = 0
      livePreviewInFlight.set(false)
      asrActive = true
    }
  }

  fun feedAsrPcm(base64Pcm: String) {
    if (!asrActive) return
    val bytes = Base64.decode(base64Pcm, Base64.DEFAULT)
    if (bytes.size < 2) return

    val sampleCount = bytes.size / 2
    val incoming = FloatArray(sampleCount)
    val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    for (i in 0 until sampleCount) {
      incoming[i] = bb.getShort().toFloat() / 32768.0f
    }

    var liveWindow: FloatArray? = null
    var liveSnapshotTotalSamples = 0
    synchronized(asrLock) {
      if (!asrActive) return
      val vad = asrVad ?: return
      // Keep up to 90s raw PCM so short sessions never lose initial syllables to VAD onset latency
      if (fallbackRawSamples.size + incoming.size <= 16_000 * 90) {
        for (s in incoming) fallbackRawSamples.add(s)
      }

      val combined = FloatArray(vadRemainder.size + incoming.size)
      System.arraycopy(vadRemainder, 0, combined, 0, vadRemainder.size)
      System.arraycopy(incoming, 0, combined, vadRemainder.size, incoming.size)

      val winSize = 512
      var offset = 0
      while (offset + winSize <= combined.size) {
        val window = combined.copyOfRange(offset, offset + winSize)
        vad.acceptWaveform(window)
        offset += winSize
      }
      vadRemainder = if (offset < combined.size) {
        combined.copyOfRange(offset, combined.size)
      } else {
        FloatArray(0)
      }

      drainVadSegmentsLocked(vad)

      val nowMs = SystemClock.elapsedRealtime()
      val newSamplesSincePreview = fallbackRawSamples.size - lastLiveDecodedSampleCount
      if (
        !livePreviewInFlight.get() &&
        newSamplesSincePreview >= 12_800 &&
        nowMs - lastLiveDecodeMs >= 750L
      ) {
        val windowStart = maxOf(0, minOf(lastFinalizedSampleCount, fallbackRawSamples.size) - 6_400)
        val clampedStart = maxOf(windowStart, fallbackRawSamples.size - 16_000 * 20)
        val len = fallbackRawSamples.size - clampedStart
        if (len >= 6_400) {
          val copy = FloatArray(len)
          for (i in 0 until len) {
            copy[i] = fallbackRawSamples[clampedStart + i]
          }
          liveWindow = copy
          liveSnapshotTotalSamples = fallbackRawSamples.size
          lastLiveDecodeMs = nowMs
          lastLiveDecodedSampleCount = liveSnapshotTotalSamples
          livePreviewInFlight.set(true)
        }
      }
    }

    val previewAudio = liveWindow
    if (previewAudio != null) {
      asrExecutor.submit {
        try {
          if (!asrActive) return@submit
          val tailText = decodeFloatSamples(previewAudio)
          if (tailText.isNotEmpty() && asrActive) {
            val committed = synchronized(decodedSegments) {
              decodedSegments.joinToString(" ").trim()
            }
            val fullPartial = if (committed.isEmpty()) tailText else "$committed $tailText"
            emitAsrPartial(fullPartial.trim())
          }
        } finally {
          livePreviewInFlight.set(false)
        }
      }
    }
  }

  private fun drainVadSegmentsLocked(vad: Vad) {
    while (!vad.empty()) {
      val segment = vad.front()
      vad.pop()
      val samples = segment.samples
      if (samples.isEmpty()) continue
      lastFinalizedSampleCount = fallbackRawSamples.size
      val future = asrExecutor.submit {
        val text = decodeFloatSamples(samples)
        if (text.isNotEmpty()) {
          val partial: String
          synchronized(decodedSegments) {
            decodedSegments.add(text)
            partial = decodedSegments.joinToString(" ").trim()
          }
          emitAsrPartial(partial)
        }
      }
      pendingFutures.add(future)
    }
  }

  fun finishAsrSession(): String {
    val futuresSnapshot: List<Future<*>>
    val rawSnapshot: FloatArray
    synchronized(asrLock) {
      if (!asrActive) return ""
      rawSnapshot = fallbackRawSamples.toFloatArray()
      val useFullRawPass = rawSnapshot.size in 1600..(16_000 * 25)
      if (!useFullRawPass) {
        val vad = asrVad
        if (vad != null) {
          if (vadRemainder.isNotEmpty()) {
            val padded = FloatArray(512)
            System.arraycopy(vadRemainder, 0, padded, 0, minOf(vadRemainder.size, 512))
            vad.acceptWaveform(padded)
            vadRemainder = FloatArray(0)
          }
          vad.flush()
          drainVadSegmentsLocked(vad)
          vad.reset()
        }
      } else {
        asrVad?.reset()
        vadRemainder = FloatArray(0)
      }
      futuresSnapshot = ArrayList(pendingFutures)
      pendingFutures.clear()
      fallbackRawSamples.clear()
      lastFinalizedSampleCount = 0
      asrActive = false
    }

    if (rawSnapshot.size in 1600..(16_000 * 25)) {
      for (f in futuresSnapshot) f.cancel(false)
      val fullText = decodeFloatSamples(rawSnapshot).replace(Regex("\\s+"), " ").trim()
      if (fullText.isNotEmpty()) {
        return fullText
      }
    } else {
      for (f in futuresSnapshot) {
        try {
          f.get()
        } catch (_: Throwable) {
          // Ignore cancelled futures
        }
      }
    }

    var finalText: String
    synchronized(decodedSegments) {
      finalText = decodedSegments.joinToString(" ").trim()
    }
    if (finalText.isEmpty() && rawSnapshot.size >= 1600) {
      finalText = decodeFloatSamples(rawSnapshot)
    }
    return finalText.replace(Regex("\\s+"), " ").trim()
  }

  fun cancelAsrSession() {
    synchronized(asrLock) {
      asrActive = false
      vadRemainder = FloatArray(0)
      fallbackRawSamples.clear()
      lastFinalizedSampleCount = 0
      livePreviewInFlight.set(false)
      for (f in pendingFutures) f.cancel(true)
      pendingFutures.clear()
      synchronized(decodedSegments) {
        decodedSegments.clear()
      }
      asrVad?.reset()
    }
  }

  private fun decodeFloatSamples(samples: FloatArray): String {
    val recognizer = synchronized(asrLock) { asrRecognizer } ?: return ""
    val stream = recognizer.createStream()
    return try {
      stream.acceptWaveform(samples, sampleRate = 16_000)
      recognizer.decode(stream)
      recognizer.getResult(stream).text.trim()
    } finally {
      stream.release()
    }
  }

  // -------------------------------------------------------------------------
  // TTS (Kyutai Pocket TTS FR INT8 + Supertone Supertonic 3 INT8)
  // -------------------------------------------------------------------------

  private fun ensurePocketLoaded(): OfflineTts {
    pocketTts?.let { return it }
    if (!OnDeviceSpeechCatalog.isModelReady(context, OnDeviceSpeechCatalog.MODEL_TTS_POCKET_FR)) {
      throw IllegalStateException("Modèle Pocket TTS FR non installé")
    }
    val dir = OnDeviceSpeechCatalog.modelDir(context, OnDeviceSpeechCatalog.MODEL_TTS_POCKET_FR).absolutePath
    val config = OfflineTtsConfig(
      model = OfflineTtsModelConfig(
        pocket = OfflineTtsPocketModelConfig(
          lmFlow = "$dir/lm_flow.int8.onnx",
          lmMain = "$dir/lm_main.int8.onnx",
          encoder = "$dir/encoder.onnx",
          decoder = "$dir/decoder.onnx",
          textConditioner = "$dir/text_conditioner.onnx",
          vocabJson = "$dir/vocab.json",
          tokenScoresJson = "$dir/token_scores.json",
          voiceEmbeddingCacheCapacity = 50,
        ),
        numThreads = tuning("coeurs", 4),
        debug = false,
        provider = "cpu",
      ),
    )
    return OfflineTts(config = config).also { pocketTts = it }
  }

  private fun ensureSupertonicLoaded(): OfflineTts {
    supertonicTts?.let { return it }
    if (!OnDeviceSpeechCatalog.isModelReady(context, OnDeviceSpeechCatalog.MODEL_TTS_SUPERTONIC_3)) {
      throw IllegalStateException("Modèle Supertonic 3 non installé")
    }
    val dir = OnDeviceSpeechCatalog.modelDir(context, OnDeviceSpeechCatalog.MODEL_TTS_SUPERTONIC_3).absolutePath
    val config = OfflineTtsConfig(
      model = OfflineTtsModelConfig(
        supertonic = OfflineTtsSupertonicModelConfig(
          durationPredictor = "$dir/duration_predictor.int8.onnx",
          textEncoder = "$dir/text_encoder.int8.onnx",
          vectorEstimator = "$dir/vector_estimator.int8.onnx",
          vocoder = "$dir/vocoder.int8.onnx",
          ttsJson = "$dir/tts.json",
          unicodeIndexer = "$dir/unicode_indexer.bin",
          voiceStyle = "$dir/voice.bin",
        ),
        numThreads = 4,
        debug = false,
        provider = "cpu",
      ),
    )
    return OfflineTts(config = config).also { supertonicTts = it }
  }

  private fun resolvePocketVoice(voiceId: String): WaveData {
    val clean = voiceId.lowercase().trim()
    val effective = if (
      clean in OnDeviceSpeechCatalog.BUILTIN_POCKET_VOICES ||
      clean in OnDeviceSpeechCatalog.ARCHIVE_POCKET_VOICES
    ) {
      clean
    } else {
      "iris"
    }
    voiceWaveCache[effective]?.let { return it }

    val wave = if (effective in OnDeviceSpeechCatalog.BUILTIN_POCKET_VOICES) {
      WaveReader.readWave(context.assets, "voices/$effective.wav")
    } else {
      val dir = OnDeviceSpeechCatalog.modelDir(context, OnDeviceSpeechCatalog.MODEL_TTS_POCKET_FR).absolutePath
      val file = File(dir, "voices/$effective.wav")
      if (!file.isFile) {
        WaveReader.readWave(context.assets, "voices/iris.wav")
      } else {
        WaveReader.readWave(file.absolutePath)
      }
    }
    voiceWaveCache[effective] = wave
    return wave
  }

  fun stopSpeaking() {
    ttsGenerationId.incrementAndGet()
    cancelActiveAirRequest()
    val track = activeAudioTrack
    activeAudioTrack = null
    if (track != null) {
      try {
        track.pause()
        track.flush()
        track.stop()
      } catch (_: Throwable) {
        // Ignore AudioTrack teardown races
      } finally {
        try {
          track.release()
        } catch (_: Throwable) {}
      }
    }
    emitTtsState("idle")
  }

  private fun cancelActiveAirRequest() {
    val conn = activeAirConn
    val input = activeAirInput
    activeAirConn = null
    activeAirInput = null
    if (conn == null && input == null) return
    disconnectExecutor.submit {
      try {
        input?.close()
      } catch (_: Throwable) {}
      try {
        conn?.disconnect()
      } catch (_: Throwable) {}
    }
  }

  fun speak(
    rawText: String,
    engine: String,
    voice: String,
    speed: Float,
    lang: String,
  ) {
    val chunks = OnDeviceSpeechCatalog.splitIntoSpeechChunks(
      rawText,
      firstChunkMaxChars = tuning("premier", 85),
    )
    if (chunks.isEmpty()) return

    val startedAt = SystemClock.elapsedRealtime()
    val myGen = ttsGenerationId.incrementAndGet()
    cancelActiveAirRequest()
    stopAudioTrackOnly()
    emitTtsState("speaking")

    var track: AudioTrack? = null
    var totalFramesWritten = 0L
    var sampleRate = 24_000
    try {
      synchronized(ttsLock) {
        if (myGen != ttsGenerationId.get()) return
        val usePocket = engine != "supertonic-3"
        val cleanVoice = voice.lowercase().trim().ifEmpty { "iris" }
        val airUrl = tuningString("air_url", DEFAULT_AIR_TTS_URL).trimEnd('/')
        val airConnectTimeoutMs = tuning("air_timeout_ms", DEFAULT_AIR_CONNECT_TIMEOUT_MS)
        val tryAir = usePocket && cleanVoice == "iris" && airUrl.isNotEmpty() && airUrl != "off" &&
          SystemClock.elapsedRealtime() >= serverDownUntil

        val localTtsInitial = if (!tryAir) {
          if (usePocket) ensurePocketLoaded() else ensureSupertonicLoaded()
        } else {
          null
        }
        if (localTtsInitial != null) {
          sampleRate = localTtsInitial.sampleRate()
        }

        val clampedSpeed = speed.coerceIn(0.6f, 1.8f)
        var airSpeedApplied = false
        track = createStreamingTrack(sampleRate).also { tr ->
          if (tryAir && kotlin.math.abs(clampedSpeed - 1.0f) > 0.01f) {
            try {
              tr.playbackParams = PlaybackParams().setSpeed(clampedSpeed)
              airSpeedApplied = true
            } catch (_: Throwable) {}
          }
          // Android otherwise waits for the whole 4 s buffer to fill before the first sound.
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val startMs = tuning("seuil_ms", 150)
            try {
              tr.setStartThresholdInFrames(
                (sampleRate.toLong() * startMs / 1000L).toInt().coerceIn(1, tr.bufferCapacityInFrames),
              )
            } catch (_: Throwable) {}
          }
          activeAudioTrack = tr
          tr.play()
          logFirstSound(tr, myGen, startedAt)
        }

        val superSid = OnDeviceSpeechCatalog.SUPERTONIC_VOICES[voice.uppercase()] ?: 0
        val effectiveLang = lang.ifBlank { "fr" }

        // A second thread synthesizes/streams ahead, so a short sentence followed by a long one
        // does not leave a silence while the next one is being generated.
        val ready = ArrayBlockingQueue<ShortArray>(64)
        val done = ShortArray(0)
        val failure = AtomicReference<Throwable?>(null)
        val producer = thread(name = "aju-tts-producer") {
          var useAir = tryAir
          var cachedLocalTts: OfflineTts? = localTtsInitial
          var cachedPocketWave: WaveData? = if (!tryAir && usePocket) resolvePocketVoice(voice) else null
          try {
            for ((index, rawChunk) in chunks.withIndex()) {
              if (myGen != ttsGenerationId.get()) break
              val text = if (usePocket) {
                OnDeviceSpeechCatalog.normalizeTextForPocketFr(rawChunk)
              } else {
                rawChunk
              }
              if (text.isEmpty()) continue

              var chunkAudioSent = false
              if (useAir) {
                try {
                  streamChunkFromAir(
                    airUrl = airUrl,
                    text = text,
                    voice = cleanVoice,
                    myGen = myGen,
                    connectTimeoutMs = airConnectTimeoutMs,
                    sampleRate = sampleRate,
                    chunkIndex = index,
                    totalChunks = chunks.size,
                    startedAt = startedAt,
                    ready = ready,
                    onFirstAudio = { chunkAudioSent = true },
                  )
                  continue
                } catch (err: Throwable) {
                  if (myGen != ttsGenerationId.get()) break
                  useAir = false
                  if (!chunkAudioSent) serverDownUntil = SystemClock.elapsedRealtime() + SERVER_DOWN_BACKOFF_MS
                  logTiming(
                    "repli_local morceau=${index + 1}/${chunks.size} " +
                      "audio_deja_envoye=$chunkAudioSent raison=${err.javaClass.simpleName}",
                  )
                  // If audio from this sentence already started playing, do not repeat it.
                  if (chunkAudioSent) continue
                }
              }

              if (myGen != ttsGenerationId.get()) break
              val tts = cachedLocalTts ?: (if (usePocket) ensurePocketLoaded() else ensureSupertonicLoaded()).also {
                cachedLocalTts = it
              }
              val pocketWave = if (usePocket) {
                cachedPocketWave ?: resolvePocketVoice(voice).also { cachedPocketWave = it }
              } else {
                null
              }
              val localSpeed = if (airSpeedApplied && usePocket) 1.0f else clampedSpeed
              val genConfig = if (usePocket && pocketWave != null) {
                GenerationConfig(
                  speed = localSpeed,
                  referenceAudio = pocketWave.samples,
                  referenceSampleRate = pocketWave.sampleRate,
                  numSteps = tuning("pas", 4),
                  extra = mapOf(
                    "temperature" to "0.45",
                    "chunk_size" to tuning("bloc", 15).toString(),
                  ),
                )
              } else {
                GenerationConfig(
                  sid = superSid,
                  speed = localSpeed,
                  numSteps = 4,
                  extra = mapOf(
                    "lang" to effectiveLang,
                  ),
                )
              }

              val t0 = SystemClock.elapsedRealtime()
              val samples = tts.generateWithConfig(text = text, config = genConfig).samples
              val now = SystemClock.elapsedRealtime()
              logTiming(
                "morceau ${index + 1}/${chunks.size} source=local car=${text.length} " +
                  "synthese_ms=${now - t0} audio_ms=${samples.size * 1000L / sampleRate} " +
                  "depuis_appui_ms=${now - startedAt}",
              )
              if (samples.isEmpty()) {
                throw IllegalStateException("Audio vide généré ($engine / $voice)")
              }
              val pcm16 = floatToPcm16(samples)
              if (!offerUnlessCancelled(ready, pcm16, myGen)) break
            }
          } catch (error: Throwable) {
            failure.set(error)
          } finally {
            offerUnlessCancelled(ready, done, myGen)
          }
        }
        try {
          while (myGen == ttsGenerationId.get()) {
            val samples = ready.poll(50, TimeUnit.MILLISECONDS) ?: continue
            if (samples === done) break
            totalFramesWritten += writePcm16Chunked(track, samples, myGen)
          }
        } finally {
          // The model and track must not be used once the lock is released.
          producer.join()
        }
        failure.get()?.let { throw it }

        // Write a tiny 150ms silence pad so Bluetooth A2DP drains cleanly before releasing.
        if (myGen == ttsGenerationId.get() && totalFramesWritten > 0L) {
          val pad = ShortArray((sampleRate * 0.15f).toInt())
          writePcm16ToTrack(track, pad)
        }
      }

      if (myGen == ttsGenerationId.get() && totalFramesWritten > 0L) {
        val tr = track
        if (tr != null) {
          val maxWaitMs = ((totalFramesWritten * 1000L) / sampleRate.coerceAtLeast(8_000)) + 2_500L
          val startWait = System.currentTimeMillis()
          while (myGen == ttsGenerationId.get()) {
            val head = tr.playbackHeadPosition.toLong() and 0xFFFFFFFFL
            if (head >= totalFramesWritten) break
            if (System.currentTimeMillis() - startWait >= maxWaitMs) break
            try {
              Thread.sleep(25L)
            } catch (_: InterruptedException) {
              break
            }
          }
          try {
            tr.stop()
          } catch (_: Throwable) {}
        }
      }
    } finally {
      if (activeAudioTrack === track) {
        activeAudioTrack = null
      }
      try {
        track?.release()
      } catch (_: Throwable) {}
      if (myGen == ttsGenerationId.get()) {
        emitTtsState("idle")
      }
    }
  }

  fun synthesizeToWav(
    rawText: String,
    engine: String,
    voice: String,
    speed: Float,
    lang: String,
    outPath: String,
  ): Int {
    val clean = if (engine != "supertonic-3") {
      OnDeviceSpeechCatalog.normalizeTextForPocketFr(rawText)
    } else {
      rawText.trim()
    }
    require(clean.isNotEmpty()) { "Texte vide" }

    synchronized(ttsLock) {
      val usePocket = engine != "supertonic-3"
      val tts = if (usePocket) ensurePocketLoaded() else ensureSupertonicLoaded()
      val clampedSpeed = speed.coerceIn(0.6f, 1.8f)
      val genConfig = if (usePocket) {
        val wave = resolvePocketVoice(voice)
        GenerationConfig(
          speed = clampedSpeed,
          referenceAudio = wave.samples,
          referenceSampleRate = wave.sampleRate,
          numSteps = 5,
          extra = mapOf("temperature" to "0.3", "chunk_size" to "15"),
        )
      } else {
        GenerationConfig(
          sid = OnDeviceSpeechCatalog.SUPERTONIC_VOICES[voice.uppercase()] ?: 0,
          speed = clampedSpeed,
          numSteps = 6,
          extra = mapOf("lang" to lang.ifBlank { "fr" }),
        )
      }
      val audio = tts.generateWithConfig(text = clean, config = genConfig)
      audio.save(outPath)
      return audio.samples.size
    }
  }

  private fun stopAudioTrackOnly() {
    val track = activeAudioTrack
    activeAudioTrack = null
    if (track != null) {
      try {
        track.pause()
        track.flush()
        track.stop()
      } catch (_: Throwable) {}
      try {
        track.release()
      } catch (_: Throwable) {}
    }
  }

  /** Loads the model and analyses the Iris voice so the first read does not pay for it. */
  private fun warmUpPocket() {
    if (pocketTts != null) return
    val t0 = SystemClock.elapsedRealtime()
    val tts = ensurePocketLoaded()
    val wave = resolvePocketVoice("iris")
    tts.generateWithConfig(
      text = "Oui.",
      config = GenerationConfig(
        referenceAudio = wave.samples,
        referenceSampleRate = wave.sampleRate,
        numSteps = 4,
        extra = mapOf("temperature" to "0.45", "chunk_size" to "15"),
      ),
    )
    logTiming("voix préparée en ${SystemClock.elapsedRealtime() - t0} ms")
  }

  /** Optional "key=value" overrides, to measure settings on a device without rebuilding. */
  private fun tuningString(key: String, fallback: String): String = try {
    File(context.getExternalFilesDir(null), "tts-reglages.txt")
      .readLines()
      .firstOrNull { it.startsWith("$key=") }
      ?.substringAfter('=')
      ?.trim()
      ?: fallback
  } catch (_: Throwable) {
    fallback
  }

  private fun tuning(key: String, fallback: Int): Int =
    tuningString(key, "").toIntOrNull() ?: fallback

  private fun streamChunkFromAir(
    airUrl: String,
    text: String,
    voice: String,
    myGen: Long,
    connectTimeoutMs: Int,
    sampleRate: Int,
    chunkIndex: Int,
    totalChunks: Int,
    startedAt: Long,
    ready: ArrayBlockingQueue<ShortArray>,
    onFirstAudio: () -> Unit,
  ) {
    val t0 = SystemClock.elapsedRealtime()
    val payload = JSONObject()
      .put("text", text)
      .put("voice", voice)
      .put("priority", "lecture")
      .toString()
      .toByteArray(Charsets.UTF_8)

    val conn = (URL("$airUrl/tts").openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = connectTimeoutMs
      readTimeout = AIR_READ_TIMEOUT_MS
      doOutput = true
      setRequestProperty("Content-Type", "application/json; charset=utf-8")
      setRequestProperty("Accept", "application/octet-stream")
      setFixedLengthStreamingMode(payload.size)
    }
    activeAirConn = conn
    try {
      if (myGen != ttsGenerationId.get()) {
        throw IOException("Annulé")
      }
      conn.outputStream.use { os ->
        os.write(payload)
        os.flush()
      }
      val status = conn.responseCode
      if (status !in 200..299) {
        throw IOException("HTTP $status")
      }

      val buf = ByteArray(4096)
      var hasPendingByte = false
      var pendingByte = 0
      var totalSamples = 0L
      var firstPacketLogged = false

      conn.inputStream.use { input ->
        activeAirInput = input
        while (myGen == ttsGenerationId.get()) {
          val n = input.read(buf)
          if (n < 0) break
          if (n == 0) continue

          val totalBytes = n + if (hasPendingByte) 1 else 0
          val sampleCount = totalBytes / 2
          val hasTrailingByte = (totalBytes % 2) == 1

          if (sampleCount > 0) {
            val shorts = ShortArray(sampleCount)
            var srcIdx = 0
            var dstIdx = 0
            if (hasPendingByte) {
              val lo = pendingByte and 0xFF
              val hi = buf[0].toInt()
              shorts[dstIdx++] = ((hi shl 8) or lo).toShort()
              srcIdx = 1
              hasPendingByte = false
            }
            while (dstIdx < sampleCount) {
              val lo = buf[srcIdx++].toInt() and 0xFF
              val hi = buf[srcIdx++].toInt()
              shorts[dstIdx++] = ((hi shl 8) or lo).toShort()
            }
            if (hasTrailingByte) {
              pendingByte = buf[n - 1].toInt() and 0xFF
              hasPendingByte = true
            }

            totalSamples += sampleCount
            if (!firstPacketLogged) {
              firstPacketLogged = true
              onFirstAudio()
              val now = SystemClock.elapsedRealtime()
              logTiming(
                "morceau ${chunkIndex + 1}/$totalChunks source=air car=${text.length} " +
                  "premier_octet_ms=${now - t0} depuis_appui_ms=${now - startedAt}",
              )
            }
            if (!offerUnlessCancelled(ready, shorts, myGen)) {
              break
            }
          } else if (hasTrailingByte && !hasPendingByte) {
            pendingByte = buf[0].toInt() and 0xFF
            hasPendingByte = true
          }
        }
      }

      if (myGen == ttsGenerationId.get()) {
        if (totalSamples == 0L) {
          throw IOException("Flux audio vide")
        }
        val now = SystemClock.elapsedRealtime()
        logTiming(
          "morceau ${chunkIndex + 1}/$totalChunks source=air_fin car=${text.length} " +
            "total_ms=${now - t0} audio_ms=${totalSamples * 1000L / sampleRate} " +
            "depuis_appui_ms=${now - startedAt}",
        )
      }
    } finally {
      activeAirInput = null
      if (activeAirConn === conn) {
        activeAirConn = null
      }
      try {
        conn.disconnect()
      } catch (_: Throwable) {}
    }
  }

  private fun offerUnlessCancelled(
    queue: ArrayBlockingQueue<ShortArray>,
    samples: ShortArray,
    myGen: Long,
  ): Boolean {
    while (myGen == ttsGenerationId.get()) {
      if (queue.offer(samples, 50, TimeUnit.MILLISECONDS)) return true
    }
    return false
  }

  /** Durations only, never the text. Readable with adb under Android/data/sh.paseo/files. */
  private fun logTiming(line: String) {
    try {
      val file = File(context.getExternalFilesDir(null) ?: return, "tts-temps.log")
      if (file.length() > 200_000L) file.delete()
      file.appendText("${System.currentTimeMillis()} $line\n")
    } catch (_: Throwable) {}
  }

  /** Records when the speaker actually starts, which is later than the first bytes received. */
  private fun logFirstSound(track: AudioTrack, myGen: Long, startedAt: Long) {
    thread(name = "aju-tts-first-sound") {
      try {
        while (myGen == ttsGenerationId.get() && activeAudioTrack === track) {
          if (track.playbackHeadPosition > 0) {
            logTiming("premier_son_ms=${SystemClock.elapsedRealtime() - startedAt}")
            break
          }
          Thread.sleep(10L)
        }
      } catch (_: Throwable) {}
    }
  }

  private fun createStreamingTrack(sampleRate: Int): AudioTrack {
    val minBuf = AudioTrack.getMinBufferSize(
      sampleRate,
      AudioFormat.CHANNEL_OUT_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    // 4-second ring buffer lets AudioTrack play chunk N asynchronously while chunk N+1 is synthesized.
    val bufferSize = maxOf(minBuf * 4, sampleRate * 4 * 2)
    return AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build(),
      )
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setSampleRate(sampleRate)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build(),
      )
      .setBufferSizeInBytes(bufferSize)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
  }

  private fun floatToPcm16(samples: FloatArray): ShortArray {
    val pcm16 = ShortArray(samples.size)
    for (i in samples.indices) {
      val clamped = samples[i].coerceIn(-1.0f, 1.0f)
      pcm16[i] = (clamped * 32767.0f).roundToInt().coerceIn(-32768, 32767).toShort()
    }
    return pcm16
  }

  private fun writePcm16Chunked(
    track: AudioTrack?,
    pcm16: ShortArray,
    myGen: Long,
  ): Int {
    if (track == null || pcm16.isEmpty()) return 0
    var written = 0
    val step = 4096
    while (written < pcm16.size && myGen == ttsGenerationId.get() && activeAudioTrack === track) {
      val len = minOf(step, pcm16.size - written)
      val n = track.write(pcm16, written, len, AudioTrack.WRITE_BLOCKING)
      if (n <= 0) break
      written += n
    }
    return written
  }

  private fun writePcm16ToTrack(track: AudioTrack?, pcm16: ShortArray): Int {
    if (track == null || pcm16.isEmpty()) return 0
    var written = 0
    while (written < pcm16.size && activeAudioTrack === track) {
      val n = track.write(pcm16, written, pcm16.size - written, AudioTrack.WRITE_BLOCKING)
      if (n <= 0) break
      written += n
    }
    return written
  }

  companion object {
    // Iris's voice server: the MacBook Pro, always at home (the Air travels and is often offline).
    private const val DEFAULT_AIR_TTS_URL = "http://100.109.119.56:18994"
    private const val SERVER_DOWN_BACKOFF_MS = 60_000L

    /** After a failed connection, skip the server for a minute so each read does not wait for it. */
    @Volatile private var serverDownUntil = 0L
    private const val DEFAULT_AIR_CONNECT_TIMEOUT_MS = 1500
    private const val AIR_READ_TIMEOUT_MS = 15_000
  }
}
