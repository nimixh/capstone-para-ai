package com.nimixh.yogaposecamera

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.SystemClock
import android.widget.FrameLayout
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors

@SuppressLint("ViewConstructor")
class YogaPoseCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onPose by EventDispatcher()
  private val onStatus by EventDispatcher()
  private val executor = Executors.newSingleThreadExecutor()
  private val preview = PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; scaleType = PreviewView.ScaleType.FILL_CENTER }
  private val overlay = PoseOverlayView(context)
  private var provider: ProcessCameraProvider? = null
  private var landmarker: PoseLandmarker? = null
  private var active = true
  private var disposed = false
  private var sequence = 0L
  private var lastEvent = 0L
  private var windowStarted = SystemClock.uptimeMillis()
  private var windowResults = 0
  private var rate = 0f
  private var delegate = "gpu"
  init { addView(preview, FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)); addView(overlay, FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)) }
  override fun onAttachedToWindow() { super.onAttachedToWindow(); if (active) start() }
  fun setActive(value: Boolean) { active = value; if (value && isAttachedToWindow) start() else stop() }
  @SuppressLint("MissingPermission") private fun start() {
    if (disposed || landmarker != null || provider != null) return
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) { onStatus(mapOf("state" to "permission-required", "message" to "Camera permission is not granted")); return }
    val owner = appContext.currentActivity as? LifecycleOwner ?: run { onStatus(mapOf("state" to "error", "message" to "Android activity has no lifecycle")); return }
    onStatus(mapOf("state" to "starting")); executor.execute {
      landmarker = make(Delegate.GPU) ?: make(Delegate.CPU)
      if (landmarker == null) { onStatus(mapOf("state" to "error", "message" to "MediaPipe could not initialize")); return@execute }
      val future = ProcessCameraProvider.getInstance(context); future.addListener({ try {
        val p = future.get(); val usePreview = Preview.Builder().build(); val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888).build()
        analysis.setAnalyzer(executor, ::analyze); p.unbindAll(); p.bindToLifecycle(owner, CameraSelector.DEFAULT_FRONT_CAMERA, usePreview, analysis); usePreview.setSurfaceProvider(preview.surfaceProvider); provider = p; onStatus(mapOf("state" to "running", "message" to "${delegate.uppercase()} delegate"))
      } catch (e: Exception) { onStatus(mapOf("state" to "error", "message" to (e.message ?: "Camera failed to start"))) } }, ContextCompat.getMainExecutor(context))
    }
  }
  private fun make(d: Delegate): PoseLandmarker? = try { delegate = if (d == Delegate.GPU) "gpu" else "cpu"; PoseLandmarker.createFromOptions(context, PoseLandmarker.PoseLandmarkerOptions.builder().setBaseOptions(BaseOptions.builder().setModelAssetPath("pose_landmarker_lite.task").setDelegate(d).build()).setRunningMode(RunningMode.LIVE_STREAM).setNumPoses(1).setResultListener(::result).setErrorListener { error -> onStatus(mapOf("state" to "error", "message" to (error.message ?: "MediaPipe inference failed"))) }.build()) } catch (_: RuntimeException) { null }
  private fun analyze(image: ImageProxy) { if (!active || disposed || landmarker == null) { image.close(); return }; try { val bitmap = Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888); bitmap.copyPixelsFromBuffer(image.planes[0].buffer); val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, Matrix().apply { postRotate(image.imageInfo.rotationDegrees.toFloat()) }, true); landmarker?.detectAsync(BitmapImageBuilder(rotated).build(), SystemClock.uptimeMillis()) } catch (e: RuntimeException) { onStatus(mapOf("state" to "error", "message" to (e.message ?: "Frame conversion failed"))) } finally { image.close() } }
  private fun result(value: PoseLandmarkerResult, image: MPImage) { val now = SystemClock.uptimeMillis(); val points = value.landmarks().firstOrNull().orEmpty(); sequence++; windowResults++; overlay.post { if (!disposed) overlay.update(points) }; val elapsed = now - windowStarted; if (elapsed >= 500) { rate = windowResults * 1000f / elapsed; windowStarted = now; windowResults = 0 }; if (now-lastEvent < 100) return; lastEvent=now; onPose(mapOf("delegate" to delegate, "fps" to rate, "inferenceMs" to (now-value.timestampMs()), "landmarkCount" to points.size, "landmarks" to points.map { mapOf("x" to it.x(), "y" to it.y(), "z" to it.z(), "visibility" to it.visibility().orElse(0f), "presence" to it.presence().orElse(0f)) }, "sequence" to sequence, "sourceHeight" to image.height, "sourceWidth" to image.width)) }
  private fun stop() { provider?.unbindAll(); provider=null; overlay.clear(); executor.execute { landmarker?.close(); landmarker=null }; onStatus(mapOf("state" to "stopped")) }
  fun dispose() { if (disposed) return; disposed=true; stop(); executor.shutdown() }
}
