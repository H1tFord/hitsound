const ERROR_MESSAGES = {
  network_error:
    'Нет связи с сервером. Проверьте, что backend запущен, и при необходимости включите VPN.',
  invalid_url:
    'Это не похоже на ссылку SoundCloud. Вставьте ссылку вида https://soundcloud.com/… или короткую on.soundcloud.com/…',
  not_found:
    'Не найдено на SoundCloud. Возможно, трек или профиль удалён, скрыт или ссылка неверна.',
  unsupported_resource:
    'Эта ссылка ведёт на неподдерживаемый тип страницы SoundCloud. Нужна ссылка на трек, плейлист или профиль артиста.',
  invalid_query: 'Введите поисковый запрос.',
  invalid_type: 'Неизвестный тип поиска.',
  invalid_kind: 'Неизвестный тип чарта.',
  unsupported_genre: 'Этот жанр пока недоступен.',
  upstream_timeout: 'SoundCloud отвечает слишком долго. Попробуйте ещё раз через несколько секунд.',
  download_timeout: 'Скачивание аудио заняло слишком много времени. Попробуйте ещё раз.',
  upstream_unavailable:
    'Не удалось связаться с SoundCloud. Проверьте соединение или включите VPN и повторите попытку.',
  upstream_error: 'SoundCloud временно недоступен. Попробуйте ещё раз чуть позже.',
  upstream_invalid_response: 'SoundCloud вернул неожиданный ответ. Попробуйте ещё раз.',
  upstream_blocked: 'SoundCloud отклонил запрос. Попробуйте ещё раз чуть позже.',
  upstream_bad_request: 'SoundCloud отклонил запрос. Проверьте ссылку или запрос.',
  client_id_unavailable:
    'Не удалось получить доступ к API SoundCloud. Повторите попытку или задайте SOUNDCLOUD_CLIENT_ID на сервере.',
  rate_limited: 'Слишком много запросов к SoundCloud. Подождите минуту и попробуйте снова.',
  geo_blocked:
    'Трек заблокирован в регионе сервера SoundCloud. Включите VPN на сервере или выберите другой трек.',
  track_unavailable:
    'Трек недоступен: он заблокирован, удалён или не отдаётся из региона сервера.',
  audio_unavailable:
    'Аудио трека недоступно (приватный, удалённый или регионально ограниченный трек).',
  preview_only: 'Доступно только 30-секундное превью — трек требует SoundCloud Go+.',
  full_version_unavailable:
    'Полная версия трека недоступна без VPN или подписки SoundCloud Go+.',
  not_a_track: 'Для скачивания нужна ссылка на один трек, а не на плейлист или профиль.',
  file_too_large: 'Файл слишком большой для скачивания с сервера.',
  download_failed: 'Не удалось скачать аудио из SoundCloud. Попробуйте ещё раз.',
  validation_error: 'Некорректный запрос. Проверьте введённые данные.',
  http_404: 'Сервис не найден. Проверьте, что backend запущен по правильному адресу.',
  http_500: 'Внутренняя ошибка сервера. Попробуйте ещё раз.',
  http_502: 'Backend временно недоступен. Попробуйте ещё раз.',
  http_503: 'Backend временно недоступен. Попробуйте ещё раз.',
  http_504: 'Backend не ответил вовремя. Попробуйте ещё раз.',
  invalid_response: 'Сервер вернул некорректный ответ. Попробуйте ещё раз.',
  offline_db_unavailable:
    'Не удалось открыть офлайн-хранилище. Проверьте, что браузер не запрещает IndexedDB (например, в приватном режиме).',
  offline_save_failed:
    'Не удалось сохранить трек в офлайн-хранилище. Попробуйте ещё раз.',
  quota_exceeded:
    'Недостаточно места на устройстве для сохранения в офлайн. Удалите лишние треки и повторите попытку.',
};

export function getErrorMessage(error) {
  if (!error) return 'Произошла неизвестная ошибка.';
  if (error.name === 'AbortError') return '';
  const code = error.code;
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  if (!error.status) return ERROR_MESSAGES.network_error;
  return error.message || 'Не удалось выполнить запрос. Попробуйте ещё раз.';
}
