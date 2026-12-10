/**
 * Tours & Travel (extension, module key "travel") — /api/travel
 *   Cab Bookings  enquiry → confirmed → assigned (Fleet trip) → completed with the final bill
 *   Price Plans   local / outstation / transfer / daily tariffs used to price bookings
 *   Tour Packages packages with day-by-day itineraries, and their bookings
 *   Bus & Seats   routes, departures and a seat map with tickets
 *   Availability  timeline of every vehicle's bookings, trips and departures (clashes in red)
 *   Coupons       discount codes for cab, tour and bus bookings
 * Sections come from the sidebar in Workspace mode (tab strip hidden there), like other modules.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { CarTaxiFront, Tags, TreePalm, BusFront, CalendarRange, TicketPercent } from 'lucide-react'
import { api } from '../../services/api'
import CabBookings from './CabBookings'
import PricePlans, { type Tariff } from './PricePlans'
import TourPackages from './TourPackages'
import BusSeats from './BusSeats'
import Availability from './Availability'
import Coupons from './Coupons'
import { errMsg } from './travelUi'

export type TravelTab = 'bookings' | 'tariffs' | 'packages' | 'bus' | 'availability' | 'coupons'
export const TRAVEL_SECTIONS: { tab: TravelTab; label: string }[] = [
  { tab: 'bookings', label: 'Cab Bookings' }, { tab: 'tariffs', label: 'Price Plans' }, { tab: 'packages', label: 'Tour Packages' }, { tab: 'bus', label: 'Bus & Seats' },
  { tab: 'availability', label: 'Availability' }, { tab: 'coupons', label: 'Offers & Coupons' },
]
const ICONS: Record<TravelTab, ReactNode> = { bookings: <CarTaxiFront size={13}/>, tariffs: <Tags size={13}/>, packages: <TreePalm size={13}/>, bus: <BusFront size={13}/>, availability: <CalendarRange size={13}/>, coupons: <TicketPercent size={13}/> }

type Props = {
  canWrite: boolean
  /** Fleet & Vehicle Tracking installed — cabs and buses can be assigned */
  fleetOn: boolean
  companyName: string
  activeTab?: TravelTab
  onTabChange?: (t: TravelTab) => void
  onSuccess: (m: string) => void
  onError: (m: string) => void
}

export default function TravelPage({ canWrite, fleetOn, companyName, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<TravelTab>('bookings')
  const tab = activeTab ?? ownTab
  const setTab = (t: TravelTab) => { setOwnTab(t); onTabChange?.(t) }
  const [tariffs, setTariffs] = useState<Tariff[]>([])
  const [loadingTariffs, setLoadingTariffs] = useState(true)

  useEffect(() => {
    api.get<Tariff[]>('/travel/tariffs').then(setTariffs).catch(e => onError(errMsg(e, 'Could not load price plans'))).finally(() => setLoadingTariffs(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {TRAVEL_SECTIONS.map(s => (
          <button key={s.tab} className={`coa-tab-btn${tab === s.tab ? ' active' : ''}`} onClick={() => setTab(s.tab)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {ICONS[s.tab]} {s.label}
            {s.tab === 'tariffs' && tariffs.length > 0 && <span className="tab-count-badge tab-count-blue">{tariffs.filter(t => t.active).length}</span>}
          </button>
        ))}
      </div>

      {tab === 'bookings' && <CabBookings tariffs={tariffs} canWrite={canWrite} fleetOn={fleetOn} companyName={companyName} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'tariffs' && <PricePlans tariffs={tariffs} setTariffs={setTariffs} canWrite={canWrite} loading={loadingTariffs} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'packages' && <TourPackages canWrite={canWrite} companyName={companyName} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'availability' && <Availability fleetOn={fleetOn} onError={onError}/>}
      {tab === 'coupons' && <Coupons canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'bus' && <BusSeats canWrite={canWrite} fleetOn={fleetOn} companyName={companyName} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
