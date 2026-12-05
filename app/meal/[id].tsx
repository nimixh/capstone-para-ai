import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { getDb } from '../../src/db/database'
import { deleteNutritionEntry, getNutritionEntry, updateNutritionEntry } from '../../src/db/records'
import type { NutritionEntry } from '../../src/domain/health'
import { BrandChip } from '../../src/dashboard/components'
import { Icon } from '../../src/dashboard/icons'
import { mealPhotoUri } from '../../src/dashboard/sections'
import { colors, radii } from '../../src/dashboard/theme'

function parseAmount(raw: string): number {
  const n = Math.round(Number(raw.replace(/[^0-9.]/g, '')))
  return Number.isFinite(n) && n >= 0 ? n : 0
}

export default function MealEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const [entry, setEntry] = useState<NutritionEntry | null | undefined>(undefined)
  const [name, setName] = useState('')
  const [restaurant, setRestaurant] = useState('')
  const [calories, setCalories] = useState('')
  const [protein, setProtein] = useState('')
  const [carbs, setCarbs] = useState('')
  const [fat, setFat] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void (async () => {
      const found = await getNutritionEntry(await getDb(), id ?? '')
      setEntry(found)
      if (found) {
        setName(found.name)
        setRestaurant(found.restaurant ?? '')
        setCalories(String(found.calories))
        setProtein(String(found.proteinG))
        setCarbs(String(found.carbsG))
        setFat(String(found.fatG))
      }
    })()
  }, [id])

  if (entry === undefined) {
    return <View style={styles.loading}><ActivityIndicator color={colors.orange} /></View>
  }
  if (entry === null) {
    return (
      <SafeAreaView style={styles.screen}>
        <Header title="Meal" onBack={() => router.back()} />
        <View style={styles.loading}><Text style={styles.missingText}>This meal is no longer in the local database.</Text></View>
      </SafeAreaView>
    )
  }

  const dateStr = new Date(entry.occurredAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  const photoUri = mealPhotoUri(entry)

  const saveMeal = async (onComplete: () => void) => {
    if (saving) return
    setSaving(true)
    try {
      await updateNutritionEntry(await getDb(), entry.id, {
        name: name.trim() || entry.name,
        restaurant: restaurant.trim() || null,
        calories: parseAmount(calories),
        proteinG: parseAmount(protein),
        carbsG: parseAmount(carbs),
        fatG: parseAmount(fat),
      })
      onComplete()
    } finally {
      setSaving(false)
    }
  }

  const onSave = () => saveMeal(() => router.back())
  const onConfirm = () => saveMeal(() => router.replace('/food'))

  const onDelete = () => {
    Alert.alert('Delete meal?', `"${entry.name}" will be removed from your log.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: () => {
          void (async () => {
            await deleteNutritionEntry(await getDb(), entry.id)
            router.back()
          })()
        },
      },
    ])
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <Header title="Edit meal" onBack={() => router.back()} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.identityRow}>
          <BrandChip platform={entry.platform} />
          <View style={styles.identityText}>
            <Text style={styles.identityDate}>{dateStr}</Text>
            <Text style={styles.identitySource}>{entry.source.startsWith('gmail') ? 'Imported from Gmail' : entry.source === 'seed' ? 'Demo entry' : entry.source === 'manual' ? 'Edited by you' : `Source: ${entry.source}`}</Text>
          </View>
        </View>

        {photoUri ? (
          <>
            <Text style={styles.fieldLabel}>PHOTO</Text>
            <Image source={{ uri: photoUri }} style={styles.mealPhoto} resizeMode="cover" />
          </>
        ) : null}

        {entry.items.length > 0 ? (
          <>
            <Text style={styles.fieldLabel}>ITEMS IN THIS ORDER ({entry.items.length})</Text>
            <View style={styles.itemsCard}>
              {entry.items.map((item, index) => (
                <View key={`${item.name}-${index}`} style={[styles.itemRow, index === entry.items.length - 1 && styles.itemRowLast]}>
                  <Text style={styles.itemName}>{item.name}</Text>
                  <Text style={styles.itemKcal}>{item.calories} kcal</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        <Text style={styles.fieldLabel}>MEAL</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Meal name" placeholderTextColor={colors.textFaint} />
        <Text style={styles.fieldLabel}>RESTAURANT</Text>
        <TextInput style={styles.input} value={restaurant} onChangeText={setRestaurant} placeholder="Optional" placeholderTextColor={colors.textFaint} />

        <Text style={styles.fieldLabel}>CALORIES</Text>
        <View style={styles.macroInputRow}>
          <TextInput style={[styles.input, styles.caloriesInput]} value={calories} onChangeText={setCalories} keyboardType="numeric" placeholder="0" placeholderTextColor={colors.textFaint} />
          <Text style={styles.caloriesUnit}>kcal</Text>
        </View>

        <View style={styles.macroGrid}>
          <View style={styles.macroCell}>
            <Text style={styles.fieldLabel}>PROTEIN (G)</Text>
            <TextInput style={styles.input} value={protein} onChangeText={setProtein} keyboardType="numeric" placeholder="0" placeholderTextColor={colors.textFaint} />
          </View>
          <View style={styles.macroCell}>
            <Text style={styles.fieldLabel}>CARBS (G)</Text>
            <TextInput style={styles.input} value={carbs} onChangeText={setCarbs} keyboardType="numeric" placeholder="0" placeholderTextColor={colors.textFaint} />
          </View>
          <View style={styles.macroCell}>
            <Text style={styles.fieldLabel}>FAT (G)</Text>
            <TextInput style={styles.input} value={fat} onChangeText={setFat} keyboardType="numeric" placeholder="0" placeholderTextColor={colors.textFaint} />
          </View>
        </View>

        {entry.status === 'pending' ? (
          <Pressable accessibilityRole="button" testID="meal-confirm" onPress={() => void onConfirm()} style={[styles.confirmButton, saving && styles.saveButtonDisabled]}>
            <Text style={styles.saveButtonText}>{saving ? 'Confirming…' : 'Confirm meal'}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" testID="meal-save" onPress={() => void onSave()} style={[styles.saveButton, entry.status === 'pending' && styles.pendingSaveButton, saving && styles.saveButtonDisabled]}>
          <Text style={[styles.saveButtonText, entry.status === 'pending' && styles.pendingSaveButtonText]}>{saving ? 'Saving…' : 'Save changes'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" testID="meal-delete" onPress={onDelete} style={styles.deleteButton}>
          <Icon name="trash" color={colors.red} size={16} />
          <Text style={styles.deleteButtonText}>Delete meal</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  )
}

function Header({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={styles.header}>
      <Pressable accessibilityRole="button" testID="meal-back" onPress={onBack} style={styles.headerButton}>
        <Text style={styles.headerButtonText}>‹</Text>
      </Pressable>
      <Text style={styles.headerTitle}>{title}</Text>
      <View style={[styles.headerButton, styles.headerButtonGhost]} />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  missingText: { color: colors.textDim, fontSize: 14 },
  header: { height: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  headerButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  headerButtonGhost: { backgroundColor: 'transparent' },
  headerButtonText: { color: colors.text, fontSize: 24, marginTop: -3 },
  headerTitle: { flex: 1, textAlign: 'center', color: colors.text, fontSize: 17, fontWeight: '700' },
  content: { paddingHorizontal: 20, paddingBottom: 40 },
  identityRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8, marginBottom: 10 },
  identityText: { marginLeft: 12 },
  identityDate: { color: colors.text, fontSize: 15, fontWeight: '600' },
  identitySource: { marginTop: 2, color: colors.textDim, fontSize: 12 },
  mealPhoto: { width: '100%', aspectRatio: 16 / 10, borderRadius: radii.button, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  fieldLabel: { marginTop: 18, marginBottom: 8, color: colors.textDim, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  itemsCard: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radii.button, paddingHorizontal: 14 },
  itemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  itemRowLast: { borderBottomWidth: 0 },
  itemName: { color: colors.text, fontSize: 15, flex: 1, marginRight: 12 },
  itemKcal: { color: colors.textDim, fontSize: 13, fontVariant: ['tabular-nums'] },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radii.button, paddingHorizontal: 14, paddingVertical: 13, color: colors.text, fontSize: 16 },
  macroInputRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  caloriesInput: { flex: 1, fontSize: 22, fontWeight: '700' },
  caloriesUnit: { color: colors.textDim, fontSize: 14 },
  macroGrid: { flexDirection: 'row', gap: 10 },
  macroCell: { flex: 1 },
  confirmButton: { marginTop: 28, backgroundColor: colors.orange, borderRadius: radii.button, paddingVertical: 16, alignItems: 'center' },
  saveButton: { marginTop: 28, backgroundColor: colors.orange, borderRadius: radii.button, paddingVertical: 16, alignItems: 'center' },
  pendingSaveButton: { marginTop: 10, backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
  saveButtonDisabled: { opacity: 0.6 },
  saveButtonText: { color: '#1a1205', fontSize: 16, fontWeight: '800' },
  pendingSaveButtonText: { color: colors.text },
  deleteButton: { marginTop: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: radii.button, borderWidth: 1, borderColor: colors.border },
  deleteButtonText: { color: colors.red, fontSize: 15, fontWeight: '700' },
})
