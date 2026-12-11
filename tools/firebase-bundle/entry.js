// Только те части Firebase, которые нужны приложению. Собирается в vendor/firebase.js.
export { initializeApp } from 'firebase/app';
export { getAuth, signInAnonymously, onAuthStateChanged, connectAuthEmulator } from 'firebase/auth';
export {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache, connectFirestoreEmulator,
  doc, collection, getDoc, getDocs, getDocsFromServer, setDoc, onSnapshot, query, where, orderBy, limit, documentId, Timestamp,
} from 'firebase/firestore';
export { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
export { getMessaging, getToken, deleteToken, onMessage, isSupported as messagingSupported } from 'firebase/messaging';
