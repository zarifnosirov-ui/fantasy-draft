// Настройки Firebase. Заполните один раз (см. SETUP.md, шаг 4).
// Эти значения не секретные: они только указывают на ваш проект, а доступ к данным
// защищают правила firestore.rules и проверки в облачной функции api.
window.FD_FIREBASE = {
  apiKey: 'AIzaSyDxqCYFEh0VjE95DYl8_FWPxkGIXFmXFJA',
  authDomain: 'fantasy-draft-9e87c.firebaseapp.com',
  projectId: 'fantasy-draft-9e87c',
  storageBucket: 'fantasy-draft-9e87c.firebasestorage.app',
  messagingSenderId: '263865123117',
  appId: '1:263865123117:web:b52885ce6aae359dac93a4',
  // Project settings → Cloud Messaging → Web Push certificates → Key pair
  vapidKey: 'BNv_QrHcf4UNWjDkr1OGRCbFJbL3m02ixcRDsX2Hm9w3DRvzaj8zuxjJGe9OuuBQf63E0DeEqulO_u5nUlU4Lms',
};
// Регион облачных функций (как в functions/index.js).
window.FD_REGION = 'us-central1';
