import { useRouter } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors } from '../src/dashboard/theme'

export default function TrackScreen() {
  const router = useRouter()
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <Text style={styles.eyebrow}>ACTIVITY TRACKING</Text>
        <Text style={styles.title}>GPS tracking lands in the next build</Text>
        {/* TODO(#27): replace this placeholder with the native GPS tracking flow. */}
        <Text style={styles.copy}>Your coach can already open this activity flow. Live route capture is the next step.</Text>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.button}><Text style={styles.buttonText}>Back to coach</Text></Pressable>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg }, content: { flex: 1, justifyContent: 'center', padding: 28 },
  eyebrow: { color: colors.orange, fontSize: 11, fontWeight: '800', letterSpacing: 1.5 }, title: { color: colors.text, fontSize: 30, lineHeight: 38, fontWeight: '800', marginTop: 10 },
  copy: { color: colors.textDim, fontSize: 15, lineHeight: 23, marginTop: 14 }, button: { alignSelf: 'flex-start', marginTop: 28, backgroundColor: colors.orange, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 12 }, buttonText: { color: '#1a1205', fontWeight: '800' },
})
