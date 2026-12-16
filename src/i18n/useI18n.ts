import { useStudioStore } from '@/store/useStudioStore';
import { translations } from '@/i18n/translations';

export function useI18n() {
  const locale = useStudioStore((s) => s.locale);
  const toggleLocale = useStudioStore((s) => s.toggleLocale);
  const setLocale = useStudioStore((s) => s.setLocale);
  return {
    locale,
    t: translations[locale],
    toggleLocale,
    setLocale,
  };
}
