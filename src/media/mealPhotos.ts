import * as FileSystem from 'expo-file-system/legacy'

let stagedPhotoUri: string | null = null

/** Copies a captured meal photo into permanent app storage so it survives cache clears. */
export async function saveMealPhoto(sourceUri: string): Promise<string> {
  const dir = `${FileSystem.documentDirectory ?? ''}meal-photos/`
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true })
  const target = `${dir}meal-${Date.now()}.jpg`
  await FileSystem.copyAsync({ from: sourceUri, to: target })
  return target
}

/** Remembers the most recently captured photo until the logMeal tool consumes it. */
export function stageMealPhoto(uri: string | null): void {
  stagedPhotoUri = uri
}

/** Returns and clears the staged photo URI; used by the logMeal agent tool. */
export function consumeStagedMealPhoto(): string | null {
  const uri = stagedPhotoUri
  stagedPhotoUri = null
  return uri
}
