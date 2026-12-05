import { useEffect, useMemo, useRef } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import type { RoutePoint } from '../domain/health'
import { colors, radii } from './theme'

type MapPoint = { latitude: number; longitude: number }
type RoutePointWithCoordinates = RoutePoint & {
  lat?: unknown
  lng?: unknown
  latitude?: unknown
  longitude?: unknown
}

type RouteMapProps = {
  route: RoutePoint[]
  onError: () => void
  height?: number
  variant?: 'inline' | 'hero'
  /** Increment to replay the route draw-on animation on the live map. */
  replayKey?: number
}

// Seeded routes are normalized x/y traces, not captured GPS coordinates. Place the demo
// traces in a consistent, street-level area until tracked routes carry GPS coordinates.
// TODO(#27): replace this fixed transform with real GPS coordinates from route capture.
const SEEDED_ROUTE_CENTER = { latitude: 12.9716, longitude: 77.5946 }
const SEEDED_ROUTE_LATITUDE_SPAN = 0.024
const SEEDED_ROUTE_LONGITUDE_SPAN = 0.032

const routeMapUri = Image.resolveAssetSource(require('../../assets/map/route-map.html')).uri

function isValidMapPoint(point: { latitude: unknown; longitude: unknown }): point is MapPoint {
  return typeof point.latitude === 'number'
    && typeof point.longitude === 'number'
    && Number.isFinite(point.latitude)
    && Number.isFinite(point.longitude)
    && point.latitude >= -90
    && point.latitude <= 90
    && point.longitude >= -180
    && point.longitude <= 180
}

function toMapPoints(route: RoutePoint[]): MapPoint[] {
  return route
    .flatMap((point) => {
      const coordinates = point as RoutePointWithCoordinates
      const directCoordinates = [
        { latitude: coordinates.lat, longitude: coordinates.lng },
        { latitude: coordinates.latitude, longitude: coordinates.longitude },
      ]
      const capturedPoint = directCoordinates.find(isValidMapPoint)

      if (capturedPoint) return [capturedPoint]
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return []

      return [{
        latitude: SEEDED_ROUTE_CENTER.latitude + (0.5 - point.y) * SEEDED_ROUTE_LATITUDE_SPAN,
        longitude: SEEDED_ROUTE_CENTER.longitude + (point.x - 0.5) * SEEDED_ROUTE_LONGITUDE_SPAN,
      }]
    })
}

export function RouteMap({ route, onError, height = 220, variant = 'inline', replayKey = 0 }: RouteMapProps) {
  const webView = useRef<WebView>(null)
  const mapRoute = useMemo(() => toMapPoints(route), [route])
  const routeMessage = useMemo(() => JSON.stringify({ type: 'route', route: mapRoute }), [mapRoute])
  const injectedRoute = useMemo(() => `
    document.documentElement.classList.toggle('route-map-hero', ${variant === 'hero'});
    window.receiveRoute(${routeMessage});
    true;
  `, [routeMessage, variant])

  const postRoute = () => webView.current?.postMessage(routeMessage)
  const postReplay = () => webView.current?.postMessage(JSON.stringify({ type: 'replay', durationMs: 2600 }))

  useEffect(() => {
    if (replayKey > 0) postReplay()
  }, [replayKey])

  useEffect(() => {
    postRoute()
  }, [routeMessage])

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as { type?: string }
      if (message.type === 'route-map.ready') postRoute()
      if (message.type === 'route-map.error') onError()
    } catch {
      // Messages from this document are optional; malformed messages do not affect the map.
    }
  }

  return (
    <View style={[styles.frame, { height }, variant === 'hero' && styles.heroFrame]}>
      <WebView
        ref={webView}
        accessibilityLabel="Route map"
        source={{ uri: routeMapUri }}
        originWhitelist={['*']}
        injectedJavaScript={injectedRoute}
        onLoadEnd={postRoute}
        onMessage={handleMessage}
        onError={onError}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        bounces={false}
        scrollEnabled={false}
        nestedScrollEnabled={false}
        overScrollMode="never"
        setSupportMultipleWindows={false}
        startInLoadingState
        renderLoading={() => <View style={styles.loading} />}
        style={styles.webView}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    height: 220,
    width: '100%',
    overflow: 'hidden',
    borderRadius: radii.card,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.28,
    shadowRadius: 12,
  },
  heroFrame: {
    borderRadius: 0,
    borderWidth: 0,
    elevation: 0,
    shadowOpacity: 0,
  },
  webView: { flex: 1, backgroundColor: colors.card },
  loading: { flex: 1, backgroundColor: colors.card },
})
