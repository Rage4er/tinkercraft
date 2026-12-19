# Remote Config — флаги и эксперименты Яндекс.Игр

Удалённая конфигурация флагов (`ysdk.getFlags`) позволяет включать промоакции и другие
переключатели без выпуска новой версии игры. Один запрос на старте, локальные значения по
умолчанию — fallback.

## Как это работает

1. `useYandexInit` после `initPlatform()` вызывает `useFlagsStore.getState().load()` — до загрузки
   экономики из облака (`loadFromCloud`), чтобы промо-флаги уже действовали на доступ к аренде/подписке.
2. `platform.getFlags(defaultFlags)`:
   - **yandex**: `ysdk.getFlags({ defaultFlags })` с таймаутом 3 с; удалённые значения имеют приоритет;
     ошибка/таймаут/старый SDK без метода → `defaultFlags` (игра не падает);
   - **clean** (без SDK): возвращает `defaultFlags`.
3. `flags-store` мержит ответ с `DEFAULT_FLAGS` и хранит строковые флаги; при изменении флагов
   подписчики экономики пересчитываются (`useFlagsStore.subscribe` → `useEconomyStore.setState({})`).

Код: `web-app/src/platform/types.ts`, `clean.ts`, `yandex.ts`, `web-app/src/store/flags-store.ts`,
`web-app/src/store/economy-store.ts`, `web-app/src/hooks/useYandexInit.ts`.

## Флаги

| Флаг | По умолчанию | Что делает |
|---|---|---|
| `flag_promo_active` | `false` | Мастер-выключатель промо. Если не `true`, остальные промо-флаги не действуют |
| `flag_promo_all_shapes_free` | `false` | При активном промо: «Все фигуры бесплатно» — 3D-текст и расширенная палитра доступны без аренды/подписки (`hasRentalRO('text3d'\|'extendedPalette')`, `canUseText3dRO()`). Баннер (`disableBanner`) не отключает |
| `flag_promo_premium_free` | `false` | При активном промо: «День Premium бесплатно» — подписка считается активной (`hasActiveSubscriptionRO()`), баннер-оффер скрыт, экспорт идёт как у подписчика |
| `flag_promo_new_feature_free` | `false` | Резерв под будущую платную фичу. Читается (`promoNewFeatureFree` / `isPromoNewFeatureFree`), пока ни на что не влияет |
| `flag_promo_start_date` | `''` | Начало окна промо: ISO-дата/время или метка времени в мс. Дата без времени — `00:00:00 UTC`. Пусто — без нижней границы |
| `flag_promo_end_date` | `''` | Конец окна промо: ISO-дата/время или мс. Дата без времени — до `23:59:59.999 UTC` включительно. Пусто — без верхней границы |
| `flag_ab_test_cover_variant` | `A` | Вариант обложки для A/B-теста (`A`/`B`) — читается (`abCoverVariant`), на геймплей не влияет |

Значения флагов — строки: булевы — `'true'` / `'false'` (`'1'`, `'yes'`, `'on'` тоже считаются `true`).
Окно промо сравнивается с серверным временем экономики (`serverTimeNow()`), чтобы перевод часов
не продлевал акцию.

## Настройка в консоли Яндекс.Игр

Создайте флаги в разделе «Флаги и эксперименты» с такими же именами и строковыми значениями:
промо — `flag_promo_active = true`, нужный флаг (`flag_promo_all_shapes_free` или
`flag_promo_premium_free`) = `true`, даты — `flag_promo_start_date` / `flag_promo_end_date`
(ISO, UTC). Для A/B обложки — `flag_ab_test_cover_variant = A` или `B`.

Без SDK или без флагов в консоли игра работает на `DEFAULT_FLAGS` (всё выключено) — как раньше.

## Тесты

- `src/platform/flags.test.ts` — `getFlags` платформ (clean, yandex: merge, ошибка, старый SDK).
- `src/store/flags-store.test.ts` — дефолты, загрузка/fallback, булевы значения, окно дат (UTC), подфлаги.
- `src/store/economy-store.test.ts` — промо в экономике (`all_shapes_free`, `premium_free`, окно промо,
  выключенный мастер-флаг).
- `src/hooks/useYandexInit.test.tsx` — вызов `getFlags` с `defaultFlags` при старте.

## Ограничения

- `flag_promo_new_feature_free` и `flag_ab_test_cover_variant` пока не влияют на геймплей
  (резерв/внешняя аналитика).
- UI-индикатор активной промоакции и баннер-уведомление не реализованы.
- Клиентские параметры `clientFeatures` (условия по игроку) не передаются — только `defaultFlags`.
