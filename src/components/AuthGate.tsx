import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, BarChart3, FileSpreadsheet, ShieldCheck, Users } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

export function BizonLogoMark({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="8" fill="#1D4ED8" />
      <path d="M9 24V12H15.5C17.8 12 19.2 13.1 19.2 14.9C19.2 16.2 18.4 17.2 17.2 17.6C18.8 18 19.8 19.1 19.8 20.6C19.8 22.8 18.1 24 15.6 24H9ZM12.3 16.6H15C15.8 16.6 16.3 16.1 16.3 15.4C16.3 14.7 15.8 14.3 15 14.3H12.3V16.6ZM12.3 21.6H15.3C16.2 21.6 16.8 21.1 16.8 20.3C16.8 19.5 16.2 19 15.3 19H12.3V21.6Z" fill="white" />
      <rect x="22" y="18" width="2.6" height="6" rx="0.8" fill="#93C5FD" />
      <rect x="25.8" y="12" width="2.6" height="12" rx="0.8" fill="white" />
    </svg>
  );
}

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setError('Окно входа было закрыто. Повторите попытку.');
      } else {
        setError('Не удалось выполнить вход. Проверьте, что всплывающие окна разрешены.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FC] flex items-center justify-center p-8">
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 bg-[#0F2A5C] text-white p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-10">
              <BizonLogoMark className="w-9 h-9" />
              <div>
                <div className="font-display text-lg font-bold tracking-tight leading-none">
                  BIZON
                </div>
                <div className="text-xs text-blue-200 mt-1">Sales Control</div>
              </div>
            </div>

            <h1 className="font-display text-3xl font-bold leading-tight tracking-tight mb-4 [text-wrap:balance]">
              Рабочая панель супервайзера отдела продаж
            </h1>
            <p className="text-sm text-blue-100 leading-relaxed max-w-md">
              Контроль выполнения планов, автоматический разбор выгрузок из Excel, мониторинг
              дебиторской задолженности и динамика по торговым представителям.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-6 pt-8 mt-8 border-t border-white/15">
            <div className="flex items-start gap-3">
              <FileSpreadsheet className="w-5 h-5 text-blue-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">Импорт Excel</div>
                <div className="text-xs text-blue-200 mt-0.5">
                  Авторазбор продаж, долгов и планов
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Users className="w-5 h-5 text-blue-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">6 представителей</div>
                <div className="text-xs text-blue-200 mt-0.5">
                  Команда создаётся автоматически при входе
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <BarChart3 className="w-5 h-5 text-blue-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">Аналитика и графики</div>
                <div className="text-xs text-blue-200 mt-0.5">
                  Рейтинг, спад и потерянные клиенты
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-blue-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">Сохранение данных</div>
                <div className="text-xs text-blue-200 mt-0.5">
                  Все отчёты доступны в защищённом облаке
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 p-10 flex flex-col justify-center">
          <h2 className="font-display text-2xl font-bold text-slate-900 mb-2">Вход в систему</h2>
          <p className="text-sm text-slate-600 mb-8 leading-relaxed">
            Войдите через корпоративный аккаунт Google для доступа к вашим данным, планам и
            истории загрузок Excel.
          </p>

          {error && (
            <div className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleSignIn}
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-3 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{loading ? 'Выполняется вход…' : 'Войти через Google'}</span>
            {!loading && <ArrowRight className="w-4 h-4" />}
          </button>

          <p className="mt-6 text-xs text-slate-500 leading-relaxed">
            Тестовые продажи не добавляются. После входа откроется чистая панель с уже созданным
            списком из 6 торговых представителей.
          </p>
        </div>
      </div>
    </div>
  );
}
