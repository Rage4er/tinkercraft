// src/store/flags-store.ts — Remote Config Яндекс.Игр (флаги и эксперименты)
//
// Источник: ysdk.getFlags({ defaultFlags }) — один запрос на старте игры (см. SDK_Yandex.md).
// Флаги — строки; локальные DEFAULT_FLAGS подставляются, если удалённой конфигурации нет
// (clean-сборка, ошибка/таймаут SDK, флаг не создан в консоли). Удалённые значения приоритетнее.
//
// Промо-флаги (PLAN_YANDEX.md → «Флаги для промоакций»):
//   flag_promo_active          — мастер-выключатель промо ('true'/'false');
//   flag_promo_all_shapes_free — все фигуры бесплатно (3D-текст, расширенная палитра);
//   flag_promo_premium_free    — день Premium бесплатно (подписка активна в окне промо);
//   flag_promo_new_feature_free — резерв под будущую платную фичу (читается, пока ни на что не влияет);
//   flag_promo_start_date / flag_promo_end_date — окно промо (ISO-дата/время или мс; дата без времени —
//                                                 начало/конец суток UTC; пусто — без границы);
//   flag_ab_test_cover_variant — A/B вариант обложки ('A'/'B', для внешней аналитики).
import { create } from 'zustand'
import { getPlatform } from '../platform'

export type FlagValues = Record<string, string>

/** Локальная конфигурация по умолчанию: промо выключено. */
export const DEFAULT_FLAGS: FlagValues = {
  flag_promo_active: 'false',
  flag_promo_all_shapes_free: 'false',
  flag_promo_premium_free: 'false',
  flag_promo_new_feature_free: 'false',
  flag_promo_start_date: '',
  flag_promo_end_date: '',
  flag_ab_test_cover_variant: 'A',
}

/** Строковый флаг → boolean ('true'/'1'/'yes'/'on' без учёта регистра). */
export function flagBool(value: string | undefined): boolean {
  if (!value) return false
  const v = value.trim().toLowerCase()
  return v === 'true' || v === '1' || v === 'yes' || v === 'on'
}

/** Начало окна промо: ISO-дата/время или мс; пусто/некорректно — null (без нижней границы). */
export function parseFlagStartDate(value: string | undefined): number | null {
  if (!value) return null
  const s = value.trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return Number(s)
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

/**
 * Конец окна промо: дата без времени — до 23:59:59.999 UTC этой даты (включительно),
 * иначе — точное время (ISO/мс). Пусто/некорректно — null (без верхней границы).
 */
export function parseFlagEndDate(value: string | undefined): number | null {
  if (!value) return null
  const s = value.trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return Number(s)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const t = Date.parse(`${s}T23:59:59.999Z`)
    return Number.isFinite(t) ? t : null
  }
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

/** Активна ли промоакция: flag_promo_active=true и сейчас в окне [start, end]. */
export function promoActive(flags: FlagValues, now: number = Date.now()): boolean {
  if (!flagBool(flags.flag_promo_active)) return false
  const start = parseFlagStartDate(flags.flag_promo_start_date)
  const end = parseFlagEndDate(flags.flag_promo_end_date)
  if (start !== null && now < start) return false
  if (end !== null && now > end) return false
  return true
}

/** «Все фигуры бесплатно» — активная промоакция + флаг. */
export function promoAllShapesFree(flags: FlagValues, now: number = Date.now()): boolean {
  return promoActive(flags, now) && flagBool(flags.flag_promo_all_shapes_free)
}

/** «День Premium бесплатно» — активная промоакция + флаг. */
export function promoPremiumFree(flags: FlagValues, now: number = Date.now()): boolean {
  return promoActive(flags, now) && flagBool(flags.flag_promo_premium_free)
}

/** «Новая фича бесплатно» — зарезервировано под будущую платную фичу. */
export function promoNewFeatureFree(flags: FlagValues, now: number = Date.now()): boolean {
  return promoActive(flags, now) && flagBool(flags.flag_promo_new_feature_free)
}

/** Вариант обложки для A/B-теста (внешняя аналитика; по умолчанию 'A'). */
export function abCoverVariant(flags: FlagValues): 'A' | 'B' {
  return (flags.flag_ab_test_cover_variant ?? '').trim().toUpperCase() === 'B' ? 'B' : 'A'
}

export interface FlagsStore {
  flags: FlagValues
  loaded: boolean
  /** Загрузить удалённые флаги (fallback — defaultFlags / DEFAULT_FLAGS). Никогда не бросает. */
  load: (defaultFlags?: FlagValues) => Promise<void>
  getFlag: (key: string) => string
  reset: () => void
}

export const useFlagsStore = create<FlagsStore>((set, get) => ({
  flags: { ...DEFAULT_FLAGS },
  loaded: false,

  load: async (defaultFlags = DEFAULT_FLAGS) => {
    const defaults: FlagValues = { ...DEFAULT_FLAGS, ...defaultFlags }
    let remote: FlagValues = {}
    const platform = getPlatform()
    if (platform && typeof platform.getFlags === 'function') {
      try {
        remote = await platform.getFlags(defaults)
      } catch (e) {
        console.warn('[flags] getFlags failed — defaults:', e)
      }
    }
    const flags: FlagValues = { ...defaults }
    for (const [key, value] of Object.entries(remote ?? {})) {
      if (typeof value === 'string') flags[key] = value
    }
    set({ flags, loaded: true })
  },

  getFlag: (key) => get().flags[key] ?? DEFAULT_FLAGS[key] ?? '',

  reset: () => set({ flags: { ...DEFAULT_FLAGS }, loaded: false }),
}))

/** Промо-хелперы поверх текущих флагов (для store/селекторов). */
export function isPromoActive(now: number = Date.now()): boolean {
  return promoActive(useFlagsStore.getState().flags, now)
}
export function isPromoAllShapesFree(now: number = Date.now()): boolean {
  return promoAllShapesFree(useFlagsStore.getState().flags, now)
}
export function isPromoPremiumFree(now: number = Date.now()): boolean {
  return promoPremiumFree(useFlagsStore.getState().flags, now)
}
export function isPromoNewFeatureFree(now: number = Date.now()): boolean {
  return promoNewFeatureFree(useFlagsStore.getState().flags, now)
}
