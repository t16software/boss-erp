import { useEffect, useState } from 'react'
import { api } from '../../services/api'
import WebsiteDialog from './WebsiteDialog'
import MyHrDialog from '../hrm/MyHrDialog'
import HeaderSearch from './HeaderSearch'
import BranchSwitcher, { PhoneContextChip } from './BranchSwitcher'
import { usePhone } from '../../services/usePhone'
import {
  Bell,
  Headphones,
  CreditCard,
  Network,
  SlidersHorizontal,
  AlertOctagon,
  ChevronRight,
  User,
  Settings,
  LogOut,
  Menu,
  LayoutDashboard,
  LayoutList,
  Globe,
  Expand,
  Shrink,
  Zap,
  FileText,
  FileSignature,
  BarChart3,
  MessageSquareText,
  Mail,
  CalendarCheck,
  Search,
  X,
  PackageCheck,
  ReceiptIndianRupee,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShell } from '../../contexts/ShellContext'
import type { can } from '../../services/rbac'
import { fiscalYearOptions } from '../../services/fiscalYear'
import { usePageAccess, QUICK_PAGE } from '../../services/rolePermissions'

export function AppTopbar() {
  const {
    activeUser,
    onLogout,
    notify,
    uiPrefs,
    setUiPref,
    effectiveModule,
    effectiveModuleDef,
    onModuleChange,
    onSidebarToggle,
    logoUrl,
    logoText,
    brandName,
    sysConfig,
    unreadNotifications,
    onFiscalYearChange,
    onProfileOpen,
    workspaceMode,
    userPermissions,
    onSettingsTabChange,
    enabledModules,
  } = useShell()

  // Employee self-service: shown when HRMS is installed and this sign-in is linked to an employee
  const hrmOn = !!enabledModules?.hrm
  const [myHrLinked, setMyHrLinked] = useState(false)
  const [showMyHr, setShowMyHr] = useState(false)
  useEffect(() => {
    if (!hrmOn) return
    let live = true
    api.get<{ linked: boolean }>('/hrm/me/linked').then(r => { if (live) setMyHrLinked(!!r?.linked) }).catch(() => { if (live) setMyHrLinked(false) })
    return () => { live = false }
  }, [hrmOn])

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showQuickAccess, setShowQuickAccess] = useState(false)
  // Quick Access items are pages in Roles & Permissions (General → Quick access)
  const canPage = usePageAccess()
  const quickItems = Object.values(QUICK_PAGE).filter(p => canPage(p)).length
  const [showWebsite, setShowWebsite] = useState(false)
  // Phones: the search box is hidden in the bar; this opens it as a full-width row under the header
  // Remembers the page it was opened on, so moving to another page closes it
  const [searchOn, setSearchOn] = useState<string | null>(null)
  const mobileSearch = searchOn === effectiveModule
  const setMobileSearch = (on: boolean) => setSearchOn(on ? effectiveModule : null)
  const openMobileSearch = () => {
    setMobileSearch(true)
    // HeaderSearch opens + focuses on Ctrl K — reuse that once it is visible
    window.setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })), 30)
  }
  const userCan = (p: Parameters<typeof can>[1]) => userPermissions.includes(p)
  // Platform Super Admin: open errors across all organisations (badge on the Error Log button)
  const canSeeErrors = userCan('saas:admin')
  const [openErrors, setOpenErrors] = useState(0)
  useEffect(() => {
    if (!canSeeErrors) return
    let live = true
    const read = () => api.get<{ open: number }>('/errors/summary').then(r => { if (live) setOpenErrors(r.open) }).catch(() => {})
    void read()
    const t = setInterval(read, 60_000)
    return () => { live = false; clearInterval(t) }
  }, [canSeeErrors, effectiveModule])
  const { t } = useTranslation()

  /** Convert hyphenated module key to camelCase nav translation key */
  const titleKey = (key: string) => key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {})
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {})
    }
  }

  // Phones: branch and financial year share one small chip (PhoneContextChip)
  const phone = usePhone()
  const canChangeFy = userCan('settings:manage') || userCan('config:manage')
  return (
    <>
    <header className={`topbar${mobileSearch ? ' search-open' : ''}`}>
      <div className={`topbar-brand${logoUrl ? ' has-logo' : ''}`}>
        {/* With a logo: the logo alone, centred. Without one: initials + organisation name */}
        {logoUrl
          ? <img src={logoUrl} className="topbar-logo-img" alt={brandName} title={brandName} />
          : <span className="sidebar-logo">{logoText.slice(0, 2)}</span>}
        {!logoUrl && <span className="topbar-brand-name">{brandName}</span>}
        {/* Mobile menu button — on desktop the collapse toggle lives at the bottom of the sidebar */}
        <button
          className="sidebar-collapse-btn topbar-menu-btn"
          style={effectiveModule === 'workspace' || effectiveModule === 'extensions' ? { display: 'none' } : undefined}
          onClick={onSidebarToggle}
          aria-label="Toggle sidebar"
        >
          <span className="collapse-icon-mobile"><Menu size={16}/></span>
        </button>
      </div>
      <div className="topbar-center">
        <div className="topbar-module-title">
          {effectiveModule === 'workspace'
            ? t('topbar.workspace')
            : t('title.' + titleKey(effectiveModule), { defaultValue: effectiveModuleDef.title })}
        </div>
      </div>
      <div className="topbar-right">
        <HeaderSearch/>
        {/* Phones only (CSS) */}
        <button type="button" className="topbar-icon-btn topbar-search-btn" aria-label={mobileSearch ? 'Close search' : 'Search'}
          aria-expanded={mobileSearch} onClick={() => (mobileSearch ? setMobileSearch(false) : openMobileSearch())}>
          {mobileSearch ? <X size={16}/> : <Search size={16}/>}
        </button>
        <nav className="topbar-nav">
          {quickItems > 0 && <div
            className="topbar-quick-access"
            tabIndex={0}
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setShowQuickAccess(false) }}
            onClick={() => setShowQuickAccess(!showQuickAccess)}
          >
            <button className="topbar-icon-btn" title="Quick Access" aria-label="Quick Access">
              <Zap size={16}/>
            </button>
            {showQuickAccess && (
              <div className="topbar-quick-menu">
                {canPage(QUICK_PAGE.invoice) && (
                  <button
                    className="topbar-menu-item"
                    onMouseDown={() => {
                      window.open('/quick-invoice', '_blank')
                      setShowQuickAccess(false)
                    }}
                  >
                    <FileText size={14}/> Sales Invoice
                  </button>
                )}
                {canPage(QUICK_PAGE.quotation) && (
                  <button
                    className="topbar-menu-item"
                    onMouseDown={() => {
                      window.open('/quick-invoice?type=quotation', '_blank')
                      setShowQuickAccess(false)
                    }}
                  >
                    <FileSignature size={14}/> Quotation
                  </button>
                )}
                {canPage(QUICK_PAGE.letter) && (
                  <button
                    className="topbar-menu-item"
                    onMouseDown={() => {
                      window.open('/create-letter', '_blank')
                      setShowQuickAccess(false)
                    }}
                  >
                    <Mail size={14}/> Create Letter
                  </button>
                )}
                {canPage(QUICK_PAGE.grn) && userCan('purchase:write') && enabledModules?.purchases !== false && (
                  <button
                    className="topbar-menu-item"
                    title="Receive goods from a vendor into stock — a phone-friendly page"
                    onMouseDown={() => {
                      window.open('/quick-grn', '_blank')
                      setShowQuickAccess(false)
                    }}
                  >
                    <PackageCheck size={14}/> Goods Received (GRN)
                  </button>
                )}
                {canPage(QUICK_PAGE.expense) && (
                  <button
                    className="topbar-menu-item"
                    title="Record a simple expense — rent, travel, tea, courier — with a note"
                    onMouseDown={() => {
                      window.open('/quick-expense', '_blank')
                      setShowQuickAccess(false)
                    }}
                  >
                    <ReceiptIndianRupee size={14}/> Record Expense
                  </button>
                )}
              </div>
            )}
          </div>}
          <button
            className="topbar-icon-btn"
            onClick={() => onModuleChange(effectiveModule === 'workspace' || workspaceMode ? 'dashboard' : 'workspace')}
            title={effectiveModule === 'workspace' || workspaceMode ? 'App Mode' : t('topbar.workspace')}
          >
            {effectiveModule === 'workspace' || workspaceMode ? <LayoutList size={16}/> : <LayoutDashboard size={16}/>}
          </button>
          <button
            className={`topbar-icon-btn topbar-website-btn${showWebsite ? ' active' : ''}`}
            onClick={() => setShowWebsite(true)}
            title={t('topbar.website')}
          >
            <Globe size={16}/>
          </button>
        </nav>
        {/* Icon actions — equal square buttons in one group */}
        <div className="topbar-actions">
        {userCan('notifications:read') && (
          <button
            className={`topbar-icon-btn topbar-notif${effectiveModule === 'notifications' ? ' active' : ''}`}
            onClick={() => onModuleChange('notifications')}
            title={unreadNotifications ? `${t('nav.notifications')} · ${unreadNotifications} new` : t('nav.notifications')}
          >
            <Bell size={16}/>
            {unreadNotifications > 0 && <span className="notif-badge" aria-label={`${unreadNotifications} new`}>{unreadNotifications > 9 ? '9+' : unreadNotifications}</span>}
          </button>
        )}
        {userCan('support:read') && (
          <button
            className={`topbar-icon-btn${effectiveModule === 'support' ? ' active' : ''}`}
            onClick={() => onModuleChange('support')}
            title={t('nav.support')}
          >
            <Headphones size={16}/>
          </button>
        )}
        {userCan('plan:manage') && (
          <button
            className={`topbar-icon-btn${effectiveModule === 'plans' ? ' active' : ''}`}
            onClick={() => onModuleChange('plans')}
            title="Plans & Pricing"
          >
            <CreditCard size={16}/>
          </button>
        )}
        {userCan('tenant:read') && (
          <button
            className={`topbar-icon-btn${effectiveModule === 'tenants' ? ' active' : ''}`}
            onClick={() => onModuleChange('tenants')}
            title="Tenants"
          >
            <Network size={16}/>
          </button>
        )}
        {userCan('config:manage') && (
          <button
            className={`topbar-icon-btn${effectiveModule === 'config' ? ' active' : ''}`}
            onClick={() => onModuleChange('config')}
            title="Platform Configuration"
          >
            <SlidersHorizontal size={16}/>
          </button>
        )}
        {canSeeErrors && (
          <button
            className={`topbar-icon-btn topbar-errlog${effectiveModule === 'error-logs' ? ' active' : ''}`}
            onClick={() => onModuleChange('error-logs')}
            title={openErrors ? `Error Log — ${openErrors} open` : 'Error Log'}
          >
            <AlertOctagon size={16}/>
            {openErrors > 0 && <span className="topbar-errlog-count">{openErrors > 99 ? '99+' : openErrors}</span>}
          </button>
        )}
        <button
          className="topbar-icon-btn"
          onClick={toggleFullscreen}
          title={isFullscreen ? t('common.exitFullscreen') : t('common.fullscreen')}
        >
          {isFullscreen ? <Shrink size={16}/> : <Expand size={16}/>}
        </button>
        </div>
        {phone ? (
          <PhoneContextChip fiscalYear={sysConfig.fiscalYear} fyOptions={fiscalYearOptions(sysConfig.fiscalYear)} canChangeFy={canChangeFy} onFyChange={onFiscalYearChange}/>
        ) : (<>
          <BranchSwitcher/>
          <div className="topbar-fy-wrap">
            <span className="topbar-fy-label">FY</span>
            {canChangeFy ? (
              <select
                className="topbar-fy-select"
                value={sysConfig.fiscalYear}
                onChange={e => onFiscalYearChange(e.target.value)}
              >
                {fiscalYearOptions(sysConfig.fiscalYear).map(fy => <option key={fy} value={fy}>{fy}</option>)}
              </select>
            ) : (
              <span className="topbar-fy-value">{sysConfig.fiscalYear}</span>
            )}
          </div>
        </>)}
        <div
          className="topbar-user"
          tabIndex={0}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.classList.remove('open') }}
          onClick={e => e.currentTarget.classList.toggle('open')}
        >
          <div className="user-avatar">{activeUser.name.charAt(0).toUpperCase()}</div>
          <div className="topbar-user-info">
            <span className="topbar-user-name">{activeUser.name}</span>
            <span className="topbar-user-role">{activeUser.role}</span>
          </div>
          <ChevronRight size={13} className="topbar-user-chevron"/>
          <div className="topbar-user-menu">
            <button className="topbar-menu-item" onMouseDown={onProfileOpen}>
              <User size={14}/> My Profile
            </button>
            {hrmOn && myHrLinked && (
              <button className="topbar-menu-item" onMouseDown={() => setShowMyHr(true)}>
                <CalendarCheck size={14}/> My HR · leave &amp; payslips
              </button>
            )}
            {userCan('settings:manage') && (
              <button className="topbar-menu-item" onMouseDown={() => { onSettingsTabChange('company'); onModuleChange('settings') }}>
                <Settings size={14}/> Business Control
              </button>
            )}
            {/* Phones only (CSS): header buttons that don't fit in the bar (Quick access and the
                mode switch stay in the bar itself) */}
            <div className="topbar-menu-mobile">
              <div style={{ height: 1, background: '#f1f5f9', margin: '2px 0' }}/>
              <div className="topbar-menu-section">More</div>
              <button className="topbar-menu-item" onMouseDown={() => setShowWebsite(true)}><Globe size={14}/> {t('topbar.website')}</button>
              {userCan('support:read') && <button className="topbar-menu-item" onMouseDown={() => onModuleChange('support')}><Headphones size={14}/> {t('nav.support')}</button>}
              {userCan('plan:manage') && <button className="topbar-menu-item" onMouseDown={() => onModuleChange('plans')}><CreditCard size={14}/> Plans &amp; Pricing</button>}
              {userCan('tenant:read') && <button className="topbar-menu-item" onMouseDown={() => onModuleChange('tenants')}><Network size={14}/> Tenants</button>}
              {userCan('config:manage') && <button className="topbar-menu-item" onMouseDown={() => onModuleChange('config')}><SlidersHorizontal size={14}/> Platform Configuration</button>}
              {canSeeErrors && <button className="topbar-menu-item" onMouseDown={() => onModuleChange('error-logs')}><AlertOctagon size={14}/> Error Log{openErrors > 0 ? ` (${openErrors > 99 ? '99+' : openErrors})` : ''}</button>}
            </div>
            <div style={{ height: 1, background: '#f1f5f9', margin: '2px 0' }}/>
            <div className="topbar-menu-section">Display</div>
            {([['showSummary', 'Summary', <BarChart3 key="s" size={14}/>], ['showTooltips', 'Tooltips', <MessageSquareText key="t" size={14}/>]] as const).map(([key, label, icon]) => (
              <button key={key} type="button" role="switch" aria-checked={uiPrefs[key]} className="topbar-menu-item topbar-menu-switch"
                onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setUiPref(key, !uiPrefs[key]) }}
                onClick={e => e.stopPropagation()}>
                {icon} <span className="topbar-menu-switch-label">{label}</span>
                <span className={`topbar-switch${uiPrefs[key] ? ' on' : ''}`} aria-hidden><span/></span>
              </button>
            ))}
            <div style={{ height: 1, background: '#f1f5f9', margin: '2px 0' }}/>
            <button
              className="topbar-menu-item topbar-menu-item--danger"
              onMouseDown={() => setShowLogoutConfirm(true)}
            >
              <LogOut size={14}/> Logout
            </button>
          </div>
        </div>
      </div>
    </header>

    {showMyHr && hrmOn && <MyHrDialog payrollOn={!!enabledModules?.payroll} onClose={() => setShowMyHr(false)} onSuccess={msg => notify('success', msg)} onError={msg => notify('error', msg)}/>}

    {showWebsite && (
      <WebsiteDialog
        canEdit={['Super Admin', 'Admin'].includes(activeUser.role)}
        onClose={() => setShowWebsite(false)}
        onSuccess={msg => notify('success', msg)}
        onError={msg => notify('error', msg)}
        onOpenSupport={() => onModuleChange('support')}
      />
    )}
    {showLogoutConfirm && (
      <div className="coa-modal-overlay">
        <div className="coa-modal logout-confirm-dialog" style={{ width: 'min(380px, 94vw)' }} onClick={e => e.stopPropagation()}>
          <div className="coa-modal-header">
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, fontSize: '0.95rem' }}>
              <LogOut size={16} /> Confirm Logout
            </span>
          </div>
          <div className="coa-modal-body" style={{ padding: '1.25rem', color: '#475569', fontSize: '0.9rem' }}>
            Are you sure you want to log out of <strong style={{ color: '#0f172a' }}>{brandName}</strong>?
          </div>
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={() => setShowLogoutConfirm(false)}>Cancel</button>
            <button
              className="coa-btn-primary"
              style={{ background: '#dc2626', borderColor: '#dc2626' }}
              onClick={() => { setShowLogoutConfirm(false); onLogout() }}
            >
              <LogOut size={14} /> Logout
            </button>
          </div>
        </div>
      </div>
    )}
  </>
  )
}
