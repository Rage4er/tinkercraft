// src/store/flags-store.test.ts — Remote Config: загрузка, дефолты, промо-окно
import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  platform: null as null | { getFlags: (d?: Record<string, string>) => Promise<Record<string, string>> },
}))

vi.mock('../platform', () => ({
  getPlatform: () => h.platform,
}))

import {
  DEFAULT_FLAGS,
  useFlagsStore,
  flagBool,
  parseFlagStartDate,
  parseFlagEndDate,
  promoActive,
  promoAllShapesFree,
  promoPremiumFree,
  abCoverVariant,
  isPromoAllShapesFree,
  isPromoPremiumFree,
  isPromoNewFeatureFree,
} from './flags-store'

beforeEach(() => {
  h.platform = null
  useFlagsStore.getState().reset()
})

describe('flags-store', () => {
  it('по умолчанию промо выключено, обложка A', () => {
    expect(DEFAULT_FLAGS.flag_promo_active).toBe('false')
    expect(promoActive(DEFAULT_FLAGS)).toBe(false)
    expect(abCoverVariant(DEFAULT_FLAGS)).toBe('A')
  })

  it('load: передаёт defaultFlags в getFlags и мержит удалённые значения', async () => {
    const getFlags = vi.fn(async () => ({
      flag_promo_active: 'true',
      flag_promo_all_shapes_free: 'true',
      unknown: 'x',
    }))
    h.platform = { getFlags }
    await useFlagsStore.getState().load()
    expect(getFlags).toHaveBeenCalledWith(DEFAULT_FLAGS)
    const st = useFlagsStore.getState()
    expect(st.loaded).toBe(true)
    expect(st.flags.flag_promo_active).toBe('true')
    expect(st.flags.unknown).toBe('x')
    expect(st.getFlag('flag_ab_test_cover_variant')).toBe('A')
    expect(isPromoAllShapesFree()).toBe(true)
    expect(isPromoPremiumFree()).toBe(false)
  })

  it('load: ошибка getFlags — дефолты, не бросает', async () => {
    h.platform = { getFlags: vi.fn(async () => { throw new Error('boom') }) }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(useFlagsStore.getState().load()).resolves.toBeUndefined()
    expect(useFlagsStore.getState().flags).toEqual(DEFAULT_FLAGS)
    expect(useFlagsStore.getState().loaded).toBe(true)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('load: платформы нет — дефолты', async () => {
    await useFlagsStore.getState().load({ flag_promo_active: 'false', custom: 'v' })
    expect(useFlagsStore.getState().flags.custom).toBe('v')
    expect(useFlagsStore.getState().loaded).toBe(true)
  })

  it('flagBool: true/1/yes/on без регистра, остальное false', () => {
    expect(flagBool('true')).toBe(true)
    expect(flagBool(' TRUE ')).toBe(true)
    expect(flagBool('1')).toBe(true)
    expect(flagBool('yes')).toBe(true)
    expect(flagBool('on')).toBe(true)
    expect(flagBool('false')).toBe(false)
    expect(flagBool('0')).toBe(false)
    expect(flagBool(undefined)).toBe(false)
  })

  it('окно промо: даты ISO/дата без времени (конец суток UTC включительно)', () => {
    const flags = {
      ...DEFAULT_FLAGS,
      flag_promo_active: 'true',
      flag_promo_all_shapes_free: 'true',
      flag_promo_start_date: '2026-12-20',
      flag_promo_end_date: '2026-12-25',
    }
    expect(promoActive(flags, Date.parse('2026-12-19T23:59:59Z'))).toBe(false)
    expect(promoActive(flags, Date.parse('2026-12-20T00:00:00Z'))).toBe(true)
    expect(promoAllShapesFree(flags, Date.parse('2026-12-22T12:00:00Z'))).toBe(true)
    expect(promoActive(flags, Date.parse('2026-12-25T23:59:59Z'))).toBe(true)
    expect(promoActive(flags, Date.parse('2026-12-26T00:00:00Z'))).toBe(false)
    expect(parseFlagStartDate('2026-12-20')).toBe(Date.parse('2026-12-20T00:00:00Z'))
    expect(parseFlagEndDate('2026-12-25')).toBe(Date.parse('2026-12-25T23:59:59.999Z'))
    expect(parseFlagStartDate('')).toBeNull()
    expect(parseFlagEndDate('not-a-date')).toBeNull()
  })

  it('подфлаги без active не работают; premium_free включает подписку', () => {
    const off = { ...DEFAULT_FLAGS, flag_promo_all_shapes_free: 'true', flag_promo_premium_free: 'true' }
    expect(promoAllShapesFree(off)).toBe(false)
    expect(promoPremiumFree(off)).toBe(false)
    const on = {
      ...DEFAULT_FLAGS,
      flag_promo_active: 'true',
      flag_promo_premium_free: 'true',
      flag_promo_new_feature_free: 'true',
    }
    expect(promoPremiumFree(on)).toBe(true)
    expect(isPromoNewFeatureFree()).toBe(false) // стор ещё не загружен — дефолты
    useFlagsStore.setState({ flags: on })
    expect(isPromoPremiumFree()).toBe(true)
    expect(isPromoNewFeatureFree()).toBe(true)
  })

  it('abCoverVariant: B только при b/B, иначе A', () => {
    expect(abCoverVariant({ ...DEFAULT_FLAGS, flag_ab_test_cover_variant: 'b' })).toBe('B')
    expect(abCoverVariant({ ...DEFAULT_FLAGS, flag_ab_test_cover_variant: 'A' })).toBe('A')
    expect(abCoverVariant({ ...DEFAULT_FLAGS, flag_ab_test_cover_variant: 'other' })).toBe('A')
  })
})
