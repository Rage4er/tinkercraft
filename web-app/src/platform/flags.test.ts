// src/platform/flags.test.ts — Remote Config: getFlags() платформ
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { SDK } from 'ysdk'
import { platform as cleanPlatform } from './clean'
import { platform as yandexPlatform } from './yandex'

describe('platform.getFlags — Remote Config', () => {
  const prevSdk = yandexPlatform.ysdk

  afterEach(() => {
    yandexPlatform.ysdk = prevSdk
    vi.restoreAllMocks()
  })

  it('clean: возвращает defaultFlags как есть', async () => {
    const defaults = { flag_promo_active: 'false', flag_ab_test_cover_variant: 'A' }
    await expect(cleanPlatform.getFlags(defaults)).resolves.toEqual(defaults)
  })

  it('yandex: без SDK — defaultFlags', async () => {
    yandexPlatform.ysdk = null
    await expect(yandexPlatform.getFlags({ flag_promo_active: 'false' })).resolves.toEqual({ flag_promo_active: 'false' })
  })

  it('yandex: ysdk.getFlags({ defaultFlags }), удалённые значения поверх локальных', async () => {
    const getFlags = vi.fn(async () => ({ flag_promo_active: 'true', extra: 'x' }))
    yandexPlatform.ysdk = { getFlags } as unknown as SDK
    const defaults = { flag_promo_active: 'false', flag_ab_test_cover_variant: 'A' }
    const res = await yandexPlatform.getFlags(defaults)
    expect(getFlags).toHaveBeenCalledWith({ defaultFlags: defaults })
    expect(res).toEqual({ flag_promo_active: 'true', flag_ab_test_cover_variant: 'A', extra: 'x' })
  })

  it('yandex: ошибка getFlags — defaultFlags, не бросает', async () => {
    yandexPlatform.ysdk = { getFlags: vi.fn(async () => { throw new Error('network') }) } as unknown as SDK
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(yandexPlatform.getFlags({ a: 'b' })).resolves.toEqual({ a: 'b' })
    expect(warn).toHaveBeenCalled()
  })

  it('yandex: старый SDK без метода getFlags — defaultFlags', async () => {
    yandexPlatform.ysdk = {} as SDK
    await expect(yandexPlatform.getFlags({ a: 'b' })).resolves.toEqual({ a: 'b' })
  })
})
