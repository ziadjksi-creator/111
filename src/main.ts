import { APP_NAME, versionLabel } from './app-info';
import './style.css';

const root = document.getElementById('app');
if (root) {
  root.innerHTML = `
    <h1>صفحة</h1>
    <p>أهلاً! Hello from ${APP_NAME}.</p>
    <small id="ver">${versionLabel()}</small>
  `;
}
