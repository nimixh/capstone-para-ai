package com.nimixh.yogaposecamera

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class YogaPoseCameraModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("YogaPoseCamera")
    View(YogaPoseCameraView::class) {
      Events("onPose", "onStatus")
      Prop("active") { view: YogaPoseCameraView, active: Boolean -> view.setActive(active) }
      OnViewDestroys { view: YogaPoseCameraView -> view.dispose() }
    }
  }
}
