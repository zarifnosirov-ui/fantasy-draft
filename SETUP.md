# Запуск лиги (один раз, ~30 минут)

Приложение — обычный сайт на GitHub Pages, который ставится на главный экран телефона.
Данные лиги, драфт, очки и уведомления живут в Firebase (бесплатный Google-проект).
Делает это комиссар лиги; остальным участникам достаточно открыть ссылку-приглашение.

Нужно: Google-аккаунт, ноутбук с [Node.js 22](https://nodejs.org), банковская карта (шаг 5)
и ключ [API-Football](https://www.api-football.com) (бесплатный тариф: 100 запросов в день).

## 1. Создать проект Firebase
1. Откройте <https://console.firebase.google.com> → **Create a project**.
2. Название, например `fantasy-draft`. Google Analytics можно выключить.

## 2. Включить анонимный вход
**Build → Authentication → Get started → Sign-in method → Anonymous → Enable → Save.**
Ни почты, ни паролей: телефон получает анонимный аккаунт, а в лигу человек попадает по ссылке-приглашению.

## 3. Создать базу данных
**Build → Firestore Database → Create database.**
- Location: **nam5 (United States)**. Функции в `functions/index.js` настроены на этот регион (us-central1). Если выберете другой, поменяйте `REGION` там и `FD_REGION` в `config.js`.
- Режим: **Production mode**. Правила загрузятся в шаге 7.

## 4. Скопировать настройки в приложение
1. **⚙ Project settings → General → Your apps → значок `</>` (Web)**. Hosting **не** включайте.
2. Скопируйте значения из `firebaseConfig` в файл `config.js`: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.
3. **⚙ Project settings → Cloud Messaging → Web Push certificates → Generate key pair.** Ключ — в `vapidKey` в том же файле.
4. **Authentication → Settings → Authorized domains → Add domain:** `zarifnosirov-ui.github.io`.

Эти значения не секретные: доступ к данным защищают правила `firestore.rules` и проверки в облачной функции.

## 5. Включить тариф Blaze
Драфт, подсчёт очков, заявки и уведомления работают в облачных функциях, а им нужен тариф **Blaze** (оплата по факту).
Для лиги из 6 человек расходы укладываются в бесплатные лимиты, то есть **$0**.
**Upgrade → Blaze**, привяжите карту и задайте бюджет-оповещение на $1.

## 6. Хранилище для резервных копий
**Build → Storage → Get started** (регион — US, например us-central1). Каждую ночь туда сохраняется копия лиги (`backups/ДАТА.json`, хранится 30 дней).

## 7. Загрузить правила и функции (с ноутбука)
В папке репозитория по очереди:

```bash
npm install -g firebase-tools
```

```bash
firebase login
```

```bash
firebase use --add
```
(выберите проект из шага 1)

```bash
cd functions && npm install && cd ..
```

```bash
firebase functions:secrets:set API_FOOTBALL_KEY
```
(вставьте ключ API-Football; он хранится в Secret Manager и в репозиторий не попадает)

```bash
firebase deploy --only firestore,functions,storage
```

Хотите сначала попробовать без ключа? В `functions/.env` поставьте `STATS_PROVIDER=mock` —
будут демо-клубы, демо-игроки и демо-матчи. Для настоящего сезона верните `api-football` и повторите `firebase deploy --only functions`.

## 8. Включить GitHub Pages
1. Закоммитьте `config.js` и отправьте в GitHub.
2. **GitHub → репозиторий → Settings → Pages → Source: Deploy from a branch → `main` / `(root)` → Save.**
3. Через минуту приложение откроется по адресу `https://zarifnosirov-ui.github.io/fantasy-draft/`.

GitHub Pages для **приватного** репозитория доступен только на платном тарифе GitHub.
На бесплатном сделайте репозиторий публичным (**Settings → General → Danger Zone → Change visibility**), как home-workout.
Секретов в репозитории нет: ключ API-Football лежит в Firebase.

## 9. Первый запуск
1. Откройте адрес с телефона и поставьте на главный экран:
   **iPhone:** Safari → «Поделиться» → «На экран Домой». **Android:** Chrome → ⋮ → «Установить приложение».
   На iPhone push-уведомления работают только в приложении с главного экрана (iOS 16.4+).
2. Создайте лигу — вы станете комиссаром.
3. **Ещё → Админка → «Загрузить игроков и расписание».** Бесплатный ключ даёт 100 запросов в день,
   поэтому составы 96 клубов грузятся частями (до 45 за раз): нажмите кнопку в первый день и ещё раз на второй-третий день,
   дальше данные обновляются сами каждые 30 минут.
4. **Драфт → «Пригласить команду»** — отправьте каждому другу его одноразовую ссылку.
5. Назначьте время драфта, проведите жребий; в назначенное время драфт стартует сам.

## Если что-то пошло не так
- Потерялся телефон или удалили приложение: **Админка → «Подключить телефон»** у нужной команды и новая ссылка.
- Ошибся с очками: карточка игрока → «Править статистику» (с причиной; правка видна в журнале).
- Перерыв на сборные: **Админка → Тур → «Сдвинуть на +7 дней»**.
- Журналы функций: **Firebase Console → Functions → Logs**.
