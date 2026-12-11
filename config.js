// Настройки Firebase. Заполните один раз (см. SETUP.md, шаг 4).
// Эти значения не секретные: они только указывают на ваш проект, а доступ к данным
// защищают правила firestore.rules и проверки в облачной функции api.
window.FD_FIREBASE = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
  // Project settings → Cloud Messaging → Web Push certificates → Key pair
  vapidKey: '',
};
// Регион облачных функций (как в functions/index.js).
window.FD_REGION = 'europe-west1';
