// src/platform/yandex.ts — Реализация Yandex Games SDK
// Использует централизованную инициализацию из sdk.ts (initSdk/getSdk)
//
// ⚠️ ВСЕ вызовы рекламы должны быть ТОЛЬКО через SDK методы
// ⚠️ Реклама вызывается ПОСЛЕ успешной инициализации SDK

import type { IPlatform } from './types'
import type { SDK, Player } from 'ysdk'
import { initSdk, getSdk, withTimeout } from './sdk'

class YandexPlatform implements IPlatform {
  public ysdk: SDK | null = null
  private player: Player | null = null
  private initialized = false
  private initError: string | null = null
  private readyCalled = false

  /** Таймаут getPlayer() — зависший getPlayer не должен блокировать init() */
  private static readonly GET_PLAYER_TIMEOUT_MS = 5_000

  /** Таймаут getFlags() — Remote Config не должен задерживать запуск игры */
  private static readonly GET_FLAGS_TIMEOUT_MS = 3_000

  /** P0-6: SDK готов только при успешной YaGames.init() */
  isYandexSdkReady(): boolean {
    return this.ysdk !== null
  }

  /** P0-6: тип платформы для диагностики/UI */
  getPlatformType(): string {
    return 'yandex'
  }


  /**
   * Remote Config (флаги и эксперименты, ysdk.getFlags).
   * Один запрос на старте; defaultFlags — локальный fallback, удалённые значения
   * имеют приоритет. Ошибка/таймаут не роняют игру — возвращаются defaultFlags.
   */
  async getFlags(defaultFlags: Record<string, string> = {}): Promise<Record<string, string>> {
    const fallback = { ...defaultFlags }
    if (!this.ysdk || typeof this.ysdk.getFlags !== 'function') return fallback
    try {
      const flags = await withTimeout<Record<string, string>>(
        this.ysdk.getFlags({ defaultFlags }),
        YandexPlatform.GET_FLAGS_TIMEOUT_MS,
        () => console.warn(`[Yandex] getFlags() timeout (${YandexPlatform.GET_FLAGS_TIMEOUT_MS}ms) — defaults`),
      )
      if (!flags) return fallback
      return { ...fallback, ...flags }
    } catch (e) {
      console.warn('[Yandex] getFlags() failed — defaults:', e)
      return fallback
    }
  }

  async init(): Promise<boolean> {
    if (this.initialized) return this.ysdk !== null

    try {
      // ✅ Централизованная инициализация — один init() на всё приложение
      const ysdk = await initSdk()
      if (!ysdk) {
        this.initError = 'SDK initialization failed'
        this.initialized = true
        console.warn('[Yandex] SDK not available, running in clean mode')
        return false
      }

      this.ysdk = ysdk
      console.log('[Yandex] SDK initialized successfully')

      // ⚠️ ВАЖНО: все SDK-вызовы оборачиваем в requestAnimationFrame
      // чтобы избежать React error #185 (postMessage в iframe Yandex)
      // ⚠️ Возвращаем Promise, который резолвится когда RAF завершится,
      // чтобы caller (App.tsx) ждал завершения инициализации
      return new Promise<boolean>((resolve) => {
        requestAnimationFrame(() => {
          (async () => {
            try {
              // ⚠️ LoadingAPI.ready() НЕ вызывается здесь — игра ещё грузит
              // CSG-воркер (экран "Загрузка CSG (WASM)…"). Вызов перенесён
              // в loadingReady() (App.tsx по факту готовности воркера, §A.1).
              // ⚠️ U10/P1-8: fallback-таймер 15с УБРАН — он мог сработать при
              // открытом экране "Загрузка CSG (WASM)…" (Game Ready до готовности
              // UI). Теперь LoadingAPI.ready() вызывается только по факту
              // готовности (workerOk === true → useEffect в App.tsx), без
              // временного окна, когда UI ещё грузится.

              // Инициализируем sticky banner (правый верхний угол)
              try {
                const bannerStatus = await ysdk.adv.getBannerAdvStatus()
                console.log('[Yandex] Banner status:', JSON.stringify(bannerStatus))
                await ysdk.adv.showBannerAdv()
                console.log('[Yandex] Sticky banner shown')
              } catch (e) {
                console.log('[Yandex] Banner not available (may be dashboard-controlled):', e)
              }

              // Пробуем получить игрока (с таймаутом — зависший getPlayer
              // не должен блокировать init() и загрузку экономики).
              // ⚠️ withTimeout очищает таймер при успехе — иначе после загрузки
              // player setTimeout продолжает тикать и печатает ЛОЖНОЕ
              // предупреждение «getPlayer() timeout» (см. диагностику в sdk.ts).
              const playerPromise = ysdk.getPlayer()
              try {
                this.player = await withTimeout(
                  playerPromise,
                  YandexPlatform.GET_PLAYER_TIMEOUT_MS,
                  () => console.warn(`[Yandex] getPlayer() timeout (${YandexPlatform.GET_PLAYER_TIMEOUT_MS}ms) — guest mode`),
                )
                console.log('[Yandex] Player loaded, authorized:', this.player?.isAuthorized?.())
              } catch {
                console.warn('[Yandex] Player not authorized yet, guest mode')
                this.player = null
              }
              // ⚠️ Поздний приход player: если таймаут сработал раньше, а
              // getPlayer() резолвился ПОЗЖЕ — всё равно заполняем this.player.
              // Это починит облачные сохранения (syncToCloud → saveData),
              // которые иначе молча пропускались бы в guest-режиме.
              playerPromise
                .then((late: Player) => {
                  if (late && !this.player) {
                    this.player = late
                    console.log('[Yandex] Player loaded late (after timeout), authorized:', late.isAuthorized?.())
                  }
                })
                .catch(() => { /* уже обработано выше */ })

              this.initialized = true
              resolve(true)
            } catch (e) {
              console.error('[Yandex] RAF init error:', e)
              this.initialized = true
              resolve(false)
            }
          })()
        })
      })
    } catch (e) {
      this.initError = (e as Error).message
      this.initialized = true
      console.error('[Yandex] SDK init error:', e)
      return false
    }
  }

  /**
   * Сообщить платформе, что игра загрузилась (§1.2 SDK).
   * Вызывается из App.tsx когда CSG-воркер готов (workerOk === true).
   * Вызывается ОДИН РАЗ; повторные вызовы игнорируются.
   */
  loadingReady(): void {
    if (this.readyCalled) return
    if (!this.ysdk?.features?.LoadingAPI?.ready) return
    this.readyCalled = true
    try {
      this.ysdk.features.LoadingAPI.ready()
      console.log('[Yandex] LoadingAPI.ready() sent')
    } catch (e) {
      console.error('[Yandex] LoadingAPI.ready() error:', e)
    }
  }

  /**
   * Показать полноэкранную рекламу
   * ⚠️ Вызывается ТОЛЬКО ПОСЛЕ init()
   */
  async showFullscreenAd(): Promise<boolean> {
    const adv = this.ysdk?.adv
    if (!adv) {
      console.error('[Yandex] SDK or adv not initialized')
      return false
    }
    return new Promise((resolve) => {
      try {
        adv.showFullscreenAdv({
          callbacks: {
            onOpen: () => {
              console.log('[Yandex] Fullscreen ad opened')
            },
            onClose: (wasShown: boolean) => {
              console.log('[Yandex] Fullscreen ad closed, wasShown:', wasShown)
              resolve(wasShown)
            },
            onError: (error: Error) => {
              console.error('[Yandex] Fullscreen ad error:', error)
              resolve(false)
            },
          },
        })
      } catch (error) {
        console.error('[Yandex] showFullscreenAd exception:', error)
        resolve(false)
      }
    })
  }

  /**
   * Показать видеорекламу с вознаграждением
   * ⚠️ resolve(true) ТОЛЬКО если onRewarded был вызван (пользователь досмотрел)
   */
  async showRewardedVideo(): Promise<boolean> {
    const adv = this.ysdk?.adv
    if (!adv) {
      console.error('[Yandex] SDK or adv not initialized')
      return false
    }
    return new Promise((resolve) => {
      let rewarded = false
      let settled = false
      const settle = (v: boolean) => {
        if (!settled) {
          settled = true
          resolve(v)
        }
      }
      try {
        adv.showRewardedVideo({
          callbacks: {
            onOpen: () => {
              console.log('[Yandex] Rewarded video opened')
              this.stopGameplay()
            },
            onRewarded: () => {
              console.log('[Yandex] Rewarded! User earned reward')
              rewarded = true
              // FIX (UB-2): здесь НЕ скрываем sticky-баннер. Раньше hideBannerAdv()
              // вызывался после ЛЮБОЙ досмотренной рекламы (токены, экспорт,
              // импорт), поэтому платный reward «отключить баннер на 24ч»
              // де-факто выдавался бесплатно. Скрытие баннера — ответственность
              // экономики: economy-store.watchAdForBanner() вызывает
              // platform.hideBannerAdv() только для вида рекламы `banner`.
            },
            onClose: () => {
              console.log('[Yandex] Rewarded video closed, rewarded:', rewarded)
              this.startGameplay()
              settle(rewarded)
            },
            onError: (error: Error) => {
              console.error('[Yandex] Rewarded video error:', error)
              this.startGameplay()
              settle(false)
            },
          },
        })
      } catch (error) {
        console.error('[Yandex] showRewardedVideo exception:', error)
        this.startGameplay()
        settle(false)
      }
    })
  }

  /**
   * Показать стики-баннер (§6.3, §SDK)
   * Управление через API — баннер показывается справа на десктопе
   */
  async showBannerAdv(): Promise<{ stickyAdvIsShowing: boolean; reason?: string }> {
    if (!this.ysdk?.adv) {
      return { stickyAdvIsShowing: false, reason: 'ADV_IS_NOT_CONNECTED' }
    }
    try {
      // SDK returns { reason? } but our interface needs stickyAdvIsShowing
      await this.ysdk.adv.showBannerAdv()
      return { stickyAdvIsShowing: true }
    } catch (err) {
      console.error('[Yandex] showBannerAdv error:', err)
      return { stickyAdvIsShowing: false, reason: 'UNKNOWN' }
    }
  }

  /**
   * Скрыть стики-баннер (§6.3)
   */
  async hideBannerAdv(): Promise<{ stickyAdvIsShowing: boolean }> {
    if (!this.ysdk?.adv) {
      return { stickyAdvIsShowing: false }
    }
    try {
      return await this.ysdk.adv.hideBannerAdv()
    } catch (err) {
      console.error('[Yandex] hideBannerAdv error:', err)
      return { stickyAdvIsShowing: false }
    }
  }

  /**
   * Проверить статус sticky banner
   */
  async getBannerAdvStatus(): Promise<{ stickyAdvIsShowing: boolean; reason?: string }> {
    if (!this.ysdk?.adv) {
      return { stickyAdvIsShowing: false, reason: 'ADV_IS_NOT_CONNECTED' }
    }
    try {
      const status = await this.ysdk.adv.getBannerAdvStatus()
      return { stickyAdvIsShowing: status.stickyAdvIsShowing, reason: status.reason }
    } catch (err) {
      console.error('[Yandex] getBannerAdvStatus error:', err)
      return { stickyAdvIsShowing: false, reason: 'UNKNOWN' }
    }
  }

  getPlayer(): Player | null {
    return this.player
  }

  isAuthorized(): boolean {
    return this.player?.isAuthorized?.() ?? false
  }

  async saveData(data: Record<string, unknown>): Promise<void> {
    if (!this.player) {
      console.warn('[Yandex] Cannot save: player not available')
      return
    }
    try {
      await this.player.setData(data)
    } catch (e) {
      console.error('[Yandex] Save data failed:', e)
    }
  }

  async loadData(): Promise<Record<string, unknown>> {
    if (!this.player) return {}
    try {
      return await this.player.getData()
    } catch (e) {
      console.error('[Yandex] Load data failed:', e)
      return {}
    }
  }

  async submitScore(leaderboardName: string, score: number): Promise<void> {
    if (!this.ysdk || !this.player) return
    try {
      await this.ysdk.leaderboards.setScore(leaderboardName, score)
    } catch (e) {
      console.error('[Yandex] Submit score failed:', e)
    }
  }

  async getLeaderboardEntries(
    leaderboardName: string,
    count = 10
  ): Promise<Array<{ rank: number; userId: string; score: number; playerName: string }>> {
    if (!this.ysdk) return []
    try {
      const data = await this.ysdk.leaderboards.getEntries(leaderboardName, {
        quantityTop: count,
        quantityAround: 0,
      })
      return data.entries.map((e) => ({
        rank: e.rank,
        userId: e.player.uniqueID,
        score: e.score,
        playerName: e.player.publicName || 'Unknown',
      }))
    } catch (e) {
      console.error('[Yandex] Get leaderboard failed:', e)
      return []
    }
  }

  startGameplay(): void {
    if (this.ysdk?.features?.GameplayAPI?.start) {
      try {
        this.ysdk.features.GameplayAPI.start()
      } catch (e) {
        console.error('[Yandex] GameplayAPI.start error:', e)
      }
    }
  }

  stopGameplay(): void {
    if (this.ysdk?.features?.GameplayAPI?.stop) {
      try {
        this.ysdk.features.GameplayAPI.stop()
      } catch (e) {
        console.error('[Yandex] GameplayAPI.stop error:', e)
      }
    }
  }

  /** Серверное время (§5 ECONOMY.md v2.0) — кэшируем на 30 секунд */
  private _serverTimeCache: number | null = null
  private _serverTimeCacheTime: number = 0
  private readonly SERVER_TIME_CACHE_MS = 30_000

  async getServerTime(): Promise<number> {
    // Возвращаем кэш если свежий
    if (this._serverTimeCache && Date.now() - this._serverTimeCacheTime < this.SERVER_TIME_CACHE_MS) {
      return this._serverTimeCache
    }

    if (!this.ysdk) {
      console.warn('[Yandex] getServerTime: SDK not initialized')
      return Date.now() // fallback на локальное время
    }

    try {
      const serverTime = await this.ysdk.serverTime()
      this._serverTimeCache = serverTime
      this._serverTimeCacheTime = Date.now()
      console.log('[Yandex] Server time:', serverTime, '(cached for 30s)')
      return serverTime
    } catch (err) {
      console.warn('[Yandex] getServerTime failed, using local:', err)
      return Date.now() // fallback
    }
  }

  dispose(): void {
    this.ysdk = null
    this.player = null
    this.initialized = false
    this.initError = null
    this.readyCalled = false
    this._serverTimeCache = null
    this._serverTimeCacheTime = 0
  }
}

export const platform = new YandexPlatform()
