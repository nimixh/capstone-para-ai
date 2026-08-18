package com.nimixh.yogaposecamera

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.view.View
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark

class PoseOverlayView(context: Context) : View(context) {
  private var landmarks: List<NormalizedLandmark> = emptyList()
  private val line = Paint().apply { color = Color.rgb(201, 255, 101); strokeWidth = 5f }
  private val point = Paint().apply { color = Color.WHITE; strokeWidth = 9f; strokeCap = Paint.Cap.ROUND }
  fun update(value: List<NormalizedLandmark>) { landmarks = value; postInvalidateOnAnimation() }
  fun clear() { landmarks = emptyList(); postInvalidateOnAnimation() }
  override fun onDraw(canvas: Canvas) { super.onDraw(canvas); if (landmarks.size != 33) return; links.forEach { (a, b) -> canvas.drawLine(x(landmarks[a]), y(landmarks[a]), x(landmarks[b]), y(landmarks[b]), line) }; landmarks.forEach { canvas.drawPoint(x(it), y(it), point) } }
  private fun x(p: NormalizedLandmark) = (1f - p.x()) * width
  private fun y(p: NormalizedLandmark) = p.y() * height
  companion object { private val links = arrayOf(11 to 12, 11 to 13, 13 to 15, 12 to 14, 14 to 16, 11 to 23, 12 to 24, 23 to 24, 23 to 25, 25 to 27, 24 to 26, 26 to 28) }
}
