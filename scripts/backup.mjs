import { latestBackup, restoreBackup, runBackup, runScheduledBackup, verifyBackup } from '../server/backup.js';

const [command = 'create', source, destination, extra] = process.argv.slice(2);
try {
  if (command === 'create' && !source) {
    console.log('Резервная копия создана:', runBackup());
  } else if (command === 'scheduled' && !source) {
    const copy = runScheduledBackup();
    if (copy) console.log('[DAISAR] Резервная копия:', copy);
  } else if (command === 'verify' && !destination) {
    const copy = source || latestBackup();
    const result = verifyBackup(copy);
    console.log(`Проверка пройдена. База SQLite и файловые вложения (${result.files.length} шт.).`);
    if (!result.manifest) console.log('Старый формат: файлы проверены по размеру.');
  } else if (command === 'restore' && source && destination && !extra) {
    console.log('Данные восстановлены в новую папку:', restoreBackup(source, destination));
  } else {
    throw new Error('Команды: npm run backup | npm run backup -- verify [путь] | npm run backup -- restore <путь> <новая папка>');
  }
} catch (error) {
  console.error('[DAISAR] Ошибка резервного копирования или восстановления:', error.message);
  process.exitCode = 1;
}
