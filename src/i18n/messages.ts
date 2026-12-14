// Shell (sidebar, top bar, breadcrumbs, loading and error panels) strings.
// Module screens are still English-only; see docs/DEVELOPMENT_PLAN.md (A7).

export type Locale = 'en' | 'ar';

export const LOCALES: Locale[] = ['en', 'ar'];

export const LOCALE_DIR: Record<Locale, 'ltr' | 'rtl'> = { en: 'ltr', ar: 'rtl' };

const en = {
  'brand.tagline': 'Artify Financial Ecosystem',
  'nav.primary': 'Primary navigation',
  'nav.filterModules': 'Filter 17 modules...',
  'nav.dashboard': 'Executive Dashboard',
  'nav.ai': 'AI Command Center',
  'nav.favorites': 'Favorites',
  'nav.recent': 'Recent',
  'nav.architecture': 'AFE Architecture (17 Modules)',
  'nav.pinnedFavorites': 'Pinned Favorites ({count})',
  'nav.recentlyVisited': 'Recently Visited ({count})',
  'nav.showAll': 'Show All',
  'nav.noFavorites': 'No favorites pinned yet. Click the star icon on any module, area, or voucher.',
  'nav.noRecents': 'Navigate to any module to log recent activities.',
  'nav.permissions': 'Enterprise Permissions',
  'nav.permissionActions': '{count} Actions',
  'nav.frameworkVersion': 'Artify Framework v1.0',
  'nav.ready': 'Ready',
  'nav.expand': 'Expand Navigation',
  'nav.collapse': 'Collapse Navigation',
  'nav.expandSidebar': 'Expand Sidebar',
  'nav.toggleModule': 'Show or hide {name} areas',
  'top.openNav': 'Open navigation menu',
  'top.entities': 'Operating Entities & Subsidiaries',
  'top.currency': 'Currency',
  'top.branches': 'Operating Site & Branch',
  'top.phaseActive': 'Phase 1 Architecture Active',
  'top.searchLong': 'Search 17 Modules, Vouchers, Reports...',
  'top.searchShort': 'Search',
  'top.lightMode': 'Switch to Light Mode',
  'top.darkMode': 'Switch to Dark Mode',
  'top.language': 'Switch to Arabic',
  'top.languageShort': 'ع',
  'top.aiCommand': 'AI Command',
  'top.pendingApprovals': 'Pending Approvals',
  'top.approvalQueue': 'Executive Approval Queue',
  'top.pendingCount': '{count} Pending',
  'top.viewApproval': 'View Approval',
  'top.notifications': 'Notifications',
  'top.systemNotifications': 'System Notifications',
  'top.newCount': '{count} New',
  'top.markAllRead': 'Mark all read',
  'top.department': 'Department',
  'top.switchRole': 'Switch Executive Role (Simulate Persona)',
  'top.permissionMatrix': 'Inspect Enterprise Permission Matrix',
  'top.resetDemo': 'Reset demo data',
  'top.resetDemoConfirm': 'Reset all demo data saved in this browser? Every module goes back to its starting data and the page reloads.',
  'crumb.home': 'Enterprise Home',
  'app.loadingModule': 'Loading module…',
  'error.title': 'This screen ran into a problem',
  'error.body': 'The rest of AFE is still working. Try again, or go back to the dashboard.',
  'error.retry': 'Try again',
  'error.home': 'Dashboard'
};

export type MessageKey = keyof typeof en;

const ar: Record<MessageKey, string> = {
  'brand.tagline': 'منظومة أرتفاي المالية',
  'nav.primary': 'التنقل الرئيسي',
  'nav.filterModules': 'تصفية الوحدات الـ17...',
  'nav.dashboard': 'لوحة القيادة التنفيذية',
  'nav.ai': 'مركز أوامر الذكاء الاصطناعي',
  'nav.favorites': 'المفضلة',
  'nav.recent': 'الأخيرة',
  'nav.architecture': 'بنية AFE (17 وحدة)',
  'nav.pinnedFavorites': 'المفضلة المثبتة ({count})',
  'nav.recentlyVisited': 'تمت زيارتها مؤخرًا ({count})',
  'nav.showAll': 'عرض الكل',
  'nav.noFavorites': 'لا توجد عناصر مفضلة بعد. انقر على أيقونة النجمة في أي وحدة أو مجال أو سند.',
  'nav.noRecents': 'انتقل إلى أي وحدة لتسجيل النشاطات الأخيرة.',
  'nav.permissions': 'صلاحيات المؤسسة',
  'nav.permissionActions': '{count} إجراء',
  'nav.frameworkVersion': 'إطار أرتفاي الإصدار 1.0',
  'nav.ready': 'جاهز',
  'nav.expand': 'توسيع التنقل',
  'nav.collapse': 'طي التنقل',
  'nav.expandSidebar': 'توسيع الشريط الجانبي',
  'nav.toggleModule': 'إظهار أو إخفاء مجالات {name}',
  'top.openNav': 'فتح قائمة التنقل',
  'top.entities': 'الكيانات التشغيلية والشركات التابعة',
  'top.currency': 'العملة',
  'top.branches': 'موقع التشغيل والفرع',
  'top.phaseActive': 'بنية المرحلة 1 مفعّلة',
  'top.searchLong': 'ابحث في 17 وحدة والسندات والتقارير...',
  'top.searchShort': 'بحث',
  'top.lightMode': 'التبديل إلى الوضع الفاتح',
  'top.darkMode': 'التبديل إلى الوضع الداكن',
  'top.language': 'التبديل إلى الإنجليزية',
  'top.languageShort': 'EN',
  'top.aiCommand': 'مساعد AI',
  'top.pendingApprovals': 'الموافقات المعلقة',
  'top.approvalQueue': 'قائمة الموافقات التنفيذية',
  'top.pendingCount': '{count} معلقة',
  'top.viewApproval': 'عرض الموافقة',
  'top.notifications': 'الإشعارات',
  'top.systemNotifications': 'إشعارات النظام',
  'top.newCount': '{count} جديدة',
  'top.markAllRead': 'تحديد الكل كمقروء',
  'top.department': 'القسم',
  'top.switchRole': 'تبديل الدور التنفيذي (محاكاة)',
  'top.permissionMatrix': 'فحص مصفوفة صلاحيات المؤسسة',
  'top.resetDemo': 'إعادة ضبط بيانات العرض',
  'top.resetDemoConfirm': 'هل تريد إعادة ضبط كل بيانات العرض المحفوظة في هذا المتصفح؟ ستعود كل الوحدات إلى بياناتها الأولية وسيُعاد تحميل الصفحة.',
  'crumb.home': 'الرئيسية',
  'app.loadingModule': 'جارٍ تحميل الوحدة…',
  'error.title': 'واجهت هذه الشاشة مشكلة',
  'error.body': 'بقية أجزاء AFE تعمل. حاول مرة أخرى أو ارجع إلى لوحة القيادة.',
  'error.retry': 'حاول مرة أخرى',
  'error.home': 'لوحة القيادة'
};

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, ar };

/** Arabic short names for the 17 modules, keyed by module id. English uses `shortName` from the navigation data. */
export const MODULE_NAMES_AR: Record<string, string> = {
  'system-management': 'إدارة النظام',
  'business-intelligence': 'ذكاء الأعمال والتقارير',
  administration: 'الإدارة العامة',
  'banking-treasury': 'البنوك والخزينة',
  procurement: 'المشتريات',
  'sales-crm': 'المبيعات وإدارة العملاء',
  inventory: 'المخزون والمستودعات',
  manufacturing: 'التصنيع والإنتاج',
  hr: 'الموارد البشرية',
  projects: 'المشاريع وتكاليف الأعمال',
  budgeting: 'الموازنة والتخطيط',
  scm: 'سلسلة الإمداد',
  assets: 'إدارة الأصول',
  quality: 'إدارة الجودة',
  construction: 'الإنشاءات والعقود',
  'financial-accounting': 'المحاسبة المالية',
  'compliance-risk-audit': 'الامتثال والمخاطر والتدقيق'
};

export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  let text = MESSAGES[locale][key] ?? MESSAGES.en[key];
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}
