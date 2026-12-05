import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ParaMark } from './icons'
import { colors } from './theme'

/** Shared page scaffold: dark screen, large Apple Health-style title, scrollable content. */
export function ScreenShell({ title, subtitle, children, testID }: { title: string; subtitle?: string; children: React.ReactNode; testID?: string }) {
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} testID={testID}>
        <View style={styles.brandRow}><ParaMark size={24} /><View><Text style={styles.brand}>para ai</Text><Text style={styles.brandTag}>YOUR HEALTH, IN CONTEXT</Text></View></View>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        {children}
      </ScrollView>
    </SafeAreaView>
  )
}

export function LoadingScreen({ message = 'Preparing your health data…' }: { message?: string }) {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.orange} />
      <Text style={styles.loadingText}>{message}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 40 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  brand: { color: colors.text, fontSize: 13, fontWeight: '900', letterSpacing: -0.4 },
  brandTag: { marginTop: 1, color: colors.orange, fontSize: 7, fontWeight: '800', letterSpacing: 1.1 },
  title: { color: colors.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.4 },
  subtitle: { marginTop: 4, color: colors.textDim, fontSize: 14 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  loadingText: { marginTop: 12, color: colors.textDim, fontSize: 13 },
})
