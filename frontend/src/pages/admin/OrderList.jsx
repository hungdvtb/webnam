import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { categoryApi, orderApi, productApi, productReplacementApi, shipmentApi, warehouseApi } from '../../services/api';
import { useNavigate, useLocation } from 'react-router-dom';
import AccountSelector from '../../components/AccountSelector';
import { useAuth } from '../../context/AuthContext';
import Pagination from '../../components/Pagination';
import { useTableColumns } from '../../hooks/useTableColumns';
import TableColumnSettingsPanel from '../../components/TableColumnSettingsPanel';
import {
    ORDER_TYPE_OPTIONS,
    ORDER_TYPE_PARTIAL_DELIVERY,
    ORDER_TYPE_STANDARD,
    SUPPLEMENT_RETURN_STATUS_NOT_RETURNED,
    getSupplementReturnStatusLabel,
    getOrderTypeMeta,
    isSpecialOrderType,
    normalizeOrderType,
} from '../../config/orderTypes';
import {
    ORDER_SOURCE_OPTIONS,
    UNKNOWN_ORDER_SOURCE,
    getOrderSourceMeta,
    normalizeOrderSource,
} from '../../config/orderSources';
import SortIndicator from '../../components/SortIndicator';
import { SHIPPING_SOUND_STORAGE_KEY, defaultSoundSettings, beep } from '../../components/admin/ShippingSettingsPanel';
import OrderInventorySlipDrawer from '../../components/admin/OrderInventorySlipDrawer';
import BatchReturnSlipModal from '../../components/admin/BatchReturnSlipModal';
import PrintCompletionConfirmModal from '../../components/admin/PrintCompletionConfirmModal';
import OrderPrintTemplateModal from '../../components/admin/OrderPrintTemplateModal';
import OrderPrintHistoryModal from './OrderPrintHistoryModal';
import ViettelPostTrackingImportModal from '../../components/admin/ViettelPostTrackingImportModal';
import AdminMultiSelect from '../../components/admin/AdminMultiSelect';
import AdminStatusBadge from '../../components/admin/AdminStatusBadge';
import OrderReturnFollowupPanel from '../../components/admin/OrderReturnFollowupPanel';
import MultiKeywordSearchInput, {
    buildActiveKeywordTokens,
    parseKeywordTokens,
    serializeKeywordTokens,
} from '../../components/admin/MultiKeywordSearchInput';
import {
    DEFAULT_ORDER_PRINT_TEMPLATE,
    closePrintSession,
    exportOrderPdf,
    printOrders,
} from '../../utils/orderPrint';
import {
    addOrderIdsToReturnWorkbench,
    clearOrderReturnWorkbench,
    loadOrderReturnWorkbenchOrderIds,
    parseQuickSelectCodes,
    removeOrderIdsFromReturnWorkbench,
} from '../../utils/orderReturnWorkbench';
import { updateOrderStatusWithExportSlipPrompt } from '../../utils/orderStatusUpdate';
import {
    getOrderItemActualDisplayName,
    getOrderItemActualDisplaySku,
    getOrderItemCurrentActualName,
    getOrderItemCurrentActualSku,
    getOrderItemCurrentName,
    getOrderItemCurrentSku,
    getOrderItemDisplayName,
    getOrderItemDisplaySku,
    getOrderItemOriginalName,
    hasOrderItemActualProductOverride,
} from '../../utils/orderItemDisplay';
import { getStatusBadgeStyle } from '../../utils/statusBadge';
import {
    ACTIVE_ACCOUNT_CHANGED_EVENT,
    readActiveAccountId,
} from '../../utils/activeAccount';
import {
    readOrderReportDrilldownScope,
    removeOrderReportDrilldownScope,
} from '../../utils/orderReportDrilldown';
import {
    formatWholeMoneyInput,
    normalizeWholeMoneyNumber,
} from '../../utils/money';
import {
    hasAdminDataPermission,
    hasAdminPermission,
} from '../../utils/adminPermissions';

const DEFAULT_COLUMNS = [
    { id: 'order_number', label: 'Mã Đơn', minWidth: '140px', fixed: true },
    { id: 'customer', label: 'Khách Hàng', minWidth: '180px' },
    { id: 'source', label: 'Ngu\u1ed3n \u0111\u01a1n', minWidth: '126px' },
    { id: 'province', label: 'Thành phố', minWidth: '130px' },
    { id: 'ward', label: 'Phường', minWidth: '130px' },
    { id: 'shipping_address', label: 'Địa Chỉ', minWidth: '220px' },
    { id: 'items', label: 'Sản Phẩm', minWidth: '250px' },
    { id: 'total_price', label: 'Tổng Tiền', minWidth: '130px' },
    { id: 'shipping_fee', label: 'Phí Ship', minWidth: '126px', align: 'right' },
    { id: 'created_at', label: 'Ngày Đặt', minWidth: '112px' },
    { id: 'notes', label: 'Ghi Chú Đơn', minWidth: '180px' },
    { id: 'status', label: 'Trạng Thái', minWidth: '120px', align: 'left' },
    { id: 'shipping_carrier_name', label: 'Đơn vị VC', minWidth: '140px' },
    { id: 'shipping_tracking_code', label: 'Mã vận đơn', minWidth: '120px' },
    { id: 'shipping_dispatched_at', label: 'Ngày gửi VC', minWidth: '120px' },
];

DEFAULT_COLUMNS.splice(8, 0, { id: 'inventory_slips', label: 'Phiếu kho', minWidth: '180px' });

DEFAULT_COLUMNS.splice(7, 0, { id: 'cost_total', label: 'Giá vốn nhập', minWidth: '140px', align: 'right' });

DEFAULT_COLUMNS.splice(3, 0, { id: 'profit_center', label: 'Người quản lý', minWidth: '150px' });

const ORDER_TABLE_COLUMNS = [...DEFAULT_COLUMNS];
const ORDER_LIST_STORAGE_KEY = 'order_list';
const ORDER_LIST_VIEW_STATE_STORAGE_KEY = 'order_list_view_state_v1';
const ORDER_LIST_FAST_RETURN_STORAGE_KEY = 'order_list_fast_return_v1';
const ORDER_LIST_SAVED_ORDER_HANDOFF_STORAGE_KEY = 'order_list_saved_order_handoff_v1';
const ORDER_LIST_FAST_RETURN_TTL_MS = 5 * 60 * 1000;
const ORDER_COST_TOTAL_COLUMN_ID = 'cost_total';
const SHIPPING_FEE_COLUMN_ID = 'shipping_fee';
const ORDER_SOURCE_COLUMN_ID = 'source';
const ORDER_PROFIT_CENTER_COLUMN_ID = 'profit_center';
const ORDER_COLUMN_STORAGE_SCOPE_PAGE = 'order_list';
const ORDER_LIST_AUTO_REFRESH_INTERVAL_MS = 7000;
const ORDER_LIST_AUTO_REFRESH_FOCUS_COOLDOWN_MS = 1500;
const WAREHOUSE_PICKING_HISTORY_STORAGE_KEY_PREFIX = 'warehouse_picking_replacement_history_v1';
const WAREHOUSE_PICKING_HISTORY_LIMIT = 6;
const WAREHOUSE_PICKING_HISTORY_MAX_SOURCES = 400;
const ORDER_SOURCE_BADGE_CLASSNAMES = {
    FB: 'border-sky-200 bg-sky-50 text-sky-700',
    GG: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    Website: 'border-slate-200 bg-slate-50 text-slate-700',
    Zalo: 'border-blue-200 bg-blue-50 text-blue-700',
    Tiktok: 'border-zinc-300 bg-zinc-50 text-zinc-800',
    'Khach cu': 'border-amber-200 bg-amber-50 text-amber-800',
    'Chua ro': 'border-rose-200 bg-rose-50 text-rose-700',
};

const normalizeStorageScopeSegment = (value, fallback = 'default') => {
    const normalizedValue = String(value ?? '').trim();
    if (!normalizedValue) return fallback;
    return normalizedValue.replace(/[^a-zA-Z0-9_-]/g, '_');
};

const getWarehousePickingHistoryStorageKey = () => {
    if (typeof window === 'undefined') {
        return `${WAREHOUSE_PICKING_HISTORY_STORAGE_KEY_PREFIX}::default::default`;
    }

    return [
        WAREHOUSE_PICKING_HISTORY_STORAGE_KEY_PREFIX,
        normalizeStorageScopeSegment(window.localStorage.getItem('activeAccountId') || 'default'),
        normalizeStorageScopeSegment(window.localStorage.getItem('activeSiteCode') || 'default'),
    ].join('::');
};

const readWarehousePickingHistoryStore = () => {
    if (typeof window === 'undefined') return {};

    try {
        const rawValue = window.localStorage.getItem(getWarehousePickingHistoryStorageKey());
        const parsedValue = rawValue ? JSON.parse(rawValue) : {};
        return parsedValue && typeof parsedValue === 'object' && !Array.isArray(parsedValue)
            ? parsedValue
            : {};
    } catch (error) {
        console.error('Cannot read warehouse picking replacement history.', error);
        return {};
    }
};

const writeWarehousePickingHistoryStore = (store = {}) => {
    if (typeof window === 'undefined') return;

    try {
        const normalizedEntries = Object.entries(store)
            .filter(([, entries]) => Array.isArray(entries) && entries.length > 0)
            .slice(-WAREHOUSE_PICKING_HISTORY_MAX_SOURCES);
        const nextStore = Object.fromEntries(normalizedEntries);
        const storageKey = getWarehousePickingHistoryStorageKey();

        if (Object.keys(nextStore).length === 0) {
            window.localStorage.removeItem(storageKey);
        } else {
            window.localStorage.setItem(storageKey, JSON.stringify(nextStore));
        }
    } catch (error) {
        console.error('Cannot write warehouse picking replacement history.', error);
    }
};

const buildOrderColumnStorageKey = ({ userId, accountId, siteCode }) => [
    ORDER_COLUMN_STORAGE_SCOPE_PAGE,
    'user',
    normalizeStorageScopeSegment(userId),
    'account',
    normalizeStorageScopeSegment(accountId),
    'site',
    normalizeStorageScopeSegment(siteCode),
].join('_');

const LEGACY_ORDER_COLUMN_STORAGE_CANDIDATES = {
    _columns: ['_columns_default', '_columns'],
    _column_order: ['_column_order_default', '_column_order'],
    _column_widths: ['_column_widths_default', '_column_widths'],
    _columns_default: ['_columns_default'],
    _column_order_default: ['_column_order_default'],
    _column_widths_default: ['_column_widths_default'],
};

const readValidStorageJsonValue = (key) => {
    const value = window.localStorage.getItem(key);
    if (value === null) return null;

    try {
        JSON.parse(value);
        return value;
    } catch {
        return null;
    }
};

const migrateOrderColumnStorageKey = (storageKey) => {
    if (typeof window === 'undefined' || storageKey === ORDER_LIST_STORAGE_KEY) {
        return;
    }

    Object.entries(LEGACY_ORDER_COLUMN_STORAGE_CANDIDATES).forEach(([targetSuffix, sourceSuffixes]) => {
        const targetKey = `${storageKey}${targetSuffix}`;
        if (window.localStorage.getItem(targetKey) !== null) {
            return;
        }

        for (const sourceSuffix of sourceSuffixes) {
            const sourceValue = readValidStorageJsonValue(`${ORDER_LIST_STORAGE_KEY}${sourceSuffix}`);
            if (sourceValue !== null) {
                window.localStorage.setItem(targetKey, sourceValue);
                return;
            }
        }
    });
};

const getOrderSourceBadgeClassName = (source) => (
    ORDER_SOURCE_BADGE_CLASSNAMES[normalizeOrderSource(source, UNKNOWN_ORDER_SOURCE)]
    || 'border-primary/10 bg-primary/[0.03] text-primary'
);

const formatProfitCenterLabel = (center) => {
    if (!center) return '';
    const managerName = center.manager_name || center.manager?.name || '';
    return managerName ? `${managerName} - ${center.name}` : (center.name || '');
};

const EXPORT_SLIP_FILTER_OPTIONS = [
    { value: 'created', label: 'Đã tạo phiếu xuất' },
    { value: 'missing', label: 'Chưa tạo phiếu xuất' },
];

const RETURN_SLIP_FILTER_OPTIONS = [
    { value: 'created', label: 'Đã tạo phiếu hoàn' },
    { value: 'missing', label: 'Chưa tạo phiếu hoàn' },
];

const INVENTORY_SLIP_FILTERS = [
    { key: 'export_slip_state', label: 'Phiếu xuất', options: EXPORT_SLIP_FILTER_OPTIONS },
    { key: 'return_slip_state', label: 'Phiếu hoàn', options: RETURN_SLIP_FILTER_OPTIONS },
];

const INVENTORY_ORDER_SCOPE_PENDING_EXPORT = 'pending_export';
const INVENTORY_ORDER_SCOPE_PENDING_RETURN = 'pending_return';
const INVENTORY_ORDER_SCOPE_VALUES = new Set([
    INVENTORY_ORDER_SCOPE_PENDING_EXPORT,
    INVENTORY_ORDER_SCOPE_PENDING_RETURN,
]);
const ORDER_CUSTOMER_NAME_SEARCH_SCOPE = 'customer_name';
const ORDER_CUSTOMER_PHONE_SEARCH_SCOPE = 'customer_phone';
const CUSTOMER_NAME_HONORIFIC_TOKENS = new Set(['anh', 'chi', 'co', 'chu', 'bac', 'em', 'ba']);
const CUSTOMER_NAME_PREFIX_TOKENS = new Set([
    'nguyen', 'tran', 'le', 'pham', 'hoang', 'huynh', 'phan', 'vu', 'vo', 'dang',
    'bui', 'do', 'ho', 'ngo', 'duong', 'ly', 'truong', 'dinh', 'dao', 'mai',
    'trinh', 'ta', 'luu', 'cao', 'chau', 'lam', 'ha', 'to', 'mac', 'doan',
    'giang', 'luong', 'la', 'quach', 'tong', 'than', 'khuat', 'phung',
]);
const CUSTOMER_NAME_HINT_TOKENS = new Set([
    'van', 'thi', 'huu', 'duc', 'minh', 'thanh', 'ngoc', 'quoc', 'thuy', 'tuyen',
    'anh', 'lan', 'phuong', 'nhan', 'binh', 'hoa', 'hong', 'trang', 'linh',
]);
const PRODUCT_SEARCH_HINT_TOKENS = new Set([
    'bat', 'dia', 'lo', 'bo', 'binh', 'am', 'chen', 'coc', 'ly', 'hu', 'den',
    'tuong', 'men', 'gom', 'su', 'tho', 'nen', 'ong', 'huong', 'nam',
    'lu', 'don', 'khay', 'bong', 'hoa', 'loc', 'tai', 'sen', 'rong', 'phu',
    'quy', 'sku',
]);

const normalizeOrderSearchIntentText = (value = '') => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0111/g, 'd')
    .replace(/\u0110/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const isLikelyCustomerNameSearchTerm = (value = '') => {
    const rawValue = String(value || '').trim();
    const normalizedValue = normalizeOrderSearchIntentText(rawValue);

    if (!normalizedValue || /[0-9@#:_/\\.[\]{}-]/.test(rawValue)) {
        return false;
    }

    const tokens = normalizedValue.split(' ').filter(Boolean);
    if (tokens.length < 2 || tokens.join('').length < 5) {
        return false;
    }

    const firstToken = tokens[0];
    if (CUSTOMER_NAME_HONORIFIC_TOKENS.has(firstToken)) {
        return true;
    }

    if (PRODUCT_SEARCH_HINT_TOKENS.has(firstToken)) {
        return false;
    }

    if (CUSTOMER_NAME_PREFIX_TOKENS.has(firstToken)) {
        return true;
    }

    const hasProductHint = tokens.some((token) => PRODUCT_SEARCH_HINT_TOKENS.has(token));
    const hasCustomerNameHint = tokens.some((token) => CUSTOMER_NAME_HINT_TOKENS.has(token));

    return tokens.length >= 3 && hasCustomerNameHint && !hasProductHint;
};

const isLikelyCustomerPhoneSearchTerm = (value = '') => {
    const rawValue = String(value || '').trim();
    const digitValue = rawValue.replace(/\D+/g, '');

    return digitValue.length >= 9
        && /^(0|84)/.test(digitValue)
        && !/[^\d\s+().,;/-]/u.test(rawValue);
};

const shouldScopeOrderSearchToCustomerName = (searchTerms = []) => {
    const normalizedTerms = parseKeywordTokens(searchTerms);

    return normalizedTerms.length > 0
        && normalizedTerms.every((term) => isLikelyCustomerNameSearchTerm(term));
};

const shouldScopeOrderSearchToCustomerPhone = (searchTerms = []) => {
    const normalizedTerms = parseKeywordTokens(searchTerms);

    return normalizedTerms.length > 0
        && normalizedTerms.every((term) => isLikelyCustomerPhoneSearchTerm(term));
};

const ORDER_TYPE_BADGE_CLASSNAMES = {
    standard: 'border-primary/15 bg-primary/[0.03] text-primary/60',
    prepaid_bank_transfer: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    exchange_return: 'border-amber-200 bg-amber-50 text-amber-800',
    partial_delivery: 'border-sky-200 bg-sky-50 text-sky-700',
};

const RETURN_STATUS_BADGE_CLASSNAMES = {
    not_returned: 'border-amber-200 bg-amber-50 text-amber-800',
    returned: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

const getPartialReturnStatusBadgeClassName = (status) => (
    RETURN_STATUS_BADGE_CLASSNAMES[String(status || '').trim()]
    || RETURN_STATUS_BADGE_CLASSNAMES[SUPPLEMENT_RETURN_STATUS_NOT_RETURNED]
);

const ORDER_STATUS_EXCHANGE_COMPLETED = 'exchange_completed';
const IMPORT_COST_REFRESH_SCOPE_RANGE = 'date_range';
const IMPORT_COST_REFRESH_SCOPE_ALL = 'all_history';
const IMPORT_COST_REFRESH_PRODUCT_SCOPE_ALL = 'all_products';
const IMPORT_COST_REFRESH_PRODUCT_SCOPE_SELECTED = 'selected_products';

/**
 * Hover card that shows full product list for an order.
 * Stays open while mouse moves between trigger and card.
 * Uses Portal for unconstrained positioning and smart repositioning.
 */
const OrderProductsPortal = ({
    items,
    copiedText,
    onCopy,
    anchorRef,
    visible,
    onClose
}) => {
    const [position, setPosition] = useState(null);
    const portalRef = useRef(null);

    const updatePosition = useCallback(() => {
        if (!anchorRef.current) return;

        const viewportHeight = window.innerHeight;
        const viewportWidth = window.innerWidth;
        const cardWidth = 600;

        // Start below the main header area (approx 120px from top)
        let top = 120;
        let left = viewportWidth / 2 - cardWidth / 2;

        // Ensure it doesn't overflow bottom
        const maxHeight = viewportHeight - 160;

        setPosition({ top, left, width: cardWidth, maxHeight });
    }, [items.length]);

    useEffect(() => {
        if (visible) {
            updatePosition();
            window.addEventListener('resize', updatePosition);
            window.addEventListener('scroll', updatePosition, true);
            return () => {
                window.removeEventListener('resize', updatePosition);
                window.removeEventListener('scroll', updatePosition, true);
            };
        }
    }, [visible, updatePosition]);

    if (!visible || !items?.length) return null;

    return createPortal(
        <div className="fixed inset-0 z-[99998] flex items-start justify-start pointer-events-none">
            {/* Backdrop for focus */}
            <div
                className="absolute inset-0 bg-primary/5 backdrop-blur-[2px] pointer-events-auto animate-in fade-in duration-300"
                onClick={onClose}
            />

            <div
                ref={portalRef}
                style={{
                    position: 'fixed',
                    top: position?.top || 120,
                    left: position?.left || 0,
                    width: position?.width || 600,
                    maxHeight: position?.maxHeight || '75vh',
                    zIndex: 99999,
                    visibility: position ? 'visible' : 'hidden'
                }}
                className="bg-white border border-primary/20 shadow-[0_25px_70px_-15px_rgba(27,54,93,0.4)] rounded-sm flex flex-col pointer-events-auto animate-in fade-in zoom-in-95 slide-in-from-top-8 duration-500 origin-top"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="px-6 py-4 border-b border-primary/10 flex items-center justify-between bg-white sticky top-0 z-10">
                    <div className="flex items-center gap-4">
                        <div className="w-10 h-10 rounded-sm bg-primary/5 flex items-center justify-center border border-primary/10">
                            <span className="material-symbols-outlined text-primary text-[24px]">shopping_cart_checkout</span>
                        </div>
                        <div>
                            <p className="text-[10px] font-black text-primary/40 uppercase tracking-[0.2em] leading-tight mb-0.5">Danh sách đầy đủ</p>
                            <h3 className="text-[16px] font-extrabold text-primary tracking-tight">Chi tiết {items.length} sản phẩm</h3>
                        </div>
                    </div>
                    <button onClick={onClose} className="w-9 h-9 rounded-full hover:bg-brick/10 hover:text-brick text-primary/30 transition-all flex items-center justify-center">
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>

                {/* Sub-header columns */}
                <div className="px-6 py-2.5 bg-primary/5 flex items-center gap-4 border-b border-primary/10">
                    <div className="w-12 text-center text-[10px] font-black text-primary/40 uppercase tracking-widest">SL</div>
                    <div className="flex-1 text-[10px] font-black text-primary/40 uppercase tracking-widest text-left">Thông tin sản phẩm</div>
                    <div className="w-32 text-right text-[10px] font-black text-primary/40 uppercase tracking-widest px-4">Đơn giá</div>
                </div>

                {/* Items List */}
                <div className="flex-1 overflow-y-auto custom-scrollbar px-3 py-2 space-y-1 bg-[#FCFDFF]">
                    {items.map((item, idx) => {
                        const name = getOrderItemDisplayName(item);
                        const sku = getOrderItemDisplaySku(item) || null;
                        const originalName = getOrderItemOriginalName(item, name);
                        const price = item.price ? new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(item.price) : null;

                        return (
                            <div key={idx} className="flex items-center gap-4 px-4 py-3 transition-all group/item">
                                <div className="w-12 shrink-0 flex justify-center">
                                    <div className="flex h-8 min-w-[36px] items-center justify-center rounded-sm border border-orange-200 bg-orange-50 px-2 text-[13px] font-black leading-none text-orange-600">
                                        {formatOrderItemQuantity(item.quantity)}x
                                    </div>
                                </div>

                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 group/name_p">
                                        <span className="text-[14px] font-bold text-primary truncate block" title={name}>{name}</span>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); onCopy(name, e); }}
                                            className={`p-1 rounded-sm hover:bg-primary/10 opacity-0 group-hover/name_p:opacity-100 transition-all ${copiedText === name ? 'text-green-500 opacity-100' : 'text-primary/30'}`}
                                            title="Sao chép tên"
                                        >
                                            <span className="material-symbols-outlined text-[16px]">{copiedText === name ? 'check_circle' : 'content_copy'}</span>
                                        </button>
                                    </div>
                                    {originalName && (
                                        <div className="mt-1 truncate text-[11px] font-semibold text-primary/45">
                                            {`\u0054\u00ean g\u1ed1c: ${originalName}`}
                                        </div>
                                    )}
                                    {sku && (
                                        <div className="flex items-center gap-2 group/sku_p mt-0.5">
                                            <span className="text-[12px] font-mono font-black text-orange-600/70 tracking-tight">#{sku}</span>
                                            <button
                                                onClick={(e) => { e.stopPropagation(); onCopy(sku, e); }}
                                                className={`p-0.5 rounded-sm hover:bg-primary/10 opacity-0 group-hover/sku_p:opacity-100 transition-all ${copiedText === sku ? 'text-green-500 opacity-100' : 'text-primary/30'}`}
                                                title="Sao chép mã"
                                            >
                                                <span className="material-symbols-outlined text-[14px]">{copiedText === sku ? 'check_circle' : 'content_copy'}</span>
                                            </button>
                                        </div>
                                    )}
                                </div>

                                <div className="w-32 shrink-0 text-right px-4">
                                    {price ? (
                                        <span className="text-[15px] text-brick font-black tracking-tighter">{price}</span>
                                    ) : (
                                        <span className="text-[12px] text-primary/30 italic">Liên hệ</span>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Footer */}
                <div className="px-6 py-3 border-t border-primary/10 bg-primary/5 flex justify-between items-center rounded-b-sm">
                    <span className="text-[10px] text-primary/40 font-black uppercase tracking-[0.1em]">Nhấn ESC hoặc click vùng xám để đóng</span>
                    <div className="flex items-center gap-2">
                        <span className="text-[10px] text-primary/40 font-black uppercase">Tổng sản phẩm:</span>
                        <span className="text-[13px] text-primary font-black px-2 py-0.5 bg-white border border-primary/20 rounded-sm">{items.length}</span>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};

const StatusDropdownPortal = ({ order, orderStatuses, onUpdate, anchorRef, visible, onClose, statusMenuRef }) => {
    const [position, setPosition] = useState(null);
    useEffect(() => {
        if (visible && anchorRef.current) {
            const updatePosition = () => {
                const rect = anchorRef.current.getBoundingClientRect();
                const viewportHeight = window.innerHeight;
                const dropdownWidth = 260;
                const estimatedHeight = Math.min(orderStatuses.length * 48 + 50, viewportHeight * 0.6);
                let top = rect.bottom + 6;
                let left = rect.left + (rect.width / 2) - (dropdownWidth / 2);
                let placement = 'bottom';
                if (viewportHeight - rect.bottom < (estimatedHeight + 10) && rect.top > viewportHeight - rect.bottom) { top = rect.top - 6; placement = 'top'; }
                left = Math.max(10, Math.min(left, window.innerWidth - dropdownWidth - 20));
                setPosition({ top, left, placement });
            };
            updatePosition();
            window.addEventListener('scroll', updatePosition, true);
            window.addEventListener('resize', updatePosition);
            return () => { window.removeEventListener('scroll', updatePosition, true); window.removeEventListener('resize', updatePosition); };
        }
    }, [visible, anchorRef, orderStatuses]);

    if (!visible) return null;

    return createPortal(
        <div ref={statusMenuRef} style={{ position: 'fixed', top: position?.top || 0, left: position?.left || 0, transform: position?.placement === 'top' ? 'translateY(-100%)' : 'none', zIndex: 999999, width: 260, opacity: position ? 1 : 0 }} className={`bg-white border border-primary/10 shadow-22xl rounded-sm py-2 overflow-hidden ${position?.placement === 'top' ? 'origin-bottom' : 'origin-top'}`} onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-2.5 border-b border-primary/5 mb-1 flex items-center gap-2.5 opacity-40"><span className="material-symbols-outlined text-[16px]">swap_vert</span><p className="text-[10px] font-black uppercase tracking-[0.2em]">Cập nhật trạng thái</p></div>
            <div className="max-h-[50vh] overflow-y-auto custom-scrollbar">
                {orderStatuses.map(s => (
                    <button key={s.id} onClick={() => { onUpdate(order.id, s.code); onClose(); }} className={`w-full flex items-center justify-between px-5 py-3.5 text-sm transition-all hover:bg-primary/5 relative ${order.status === s.code ? 'bg-primary/5 text-primary font-bold' : 'text-primary'}`}>
                        <div className="flex items-center gap-4"><div className="w-4 h-4 rounded-full border-2 border-white ring-1 ring-primary/10" style={{ backgroundColor: s.color }}></div><span className="truncate text-[14px] font-bold">{s.name}</span></div>
                        {order.status === s.code && <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center"><span className="material-symbols-outlined text-[18px] text-primary font-bold">check</span></div>}
                    </button>
                ))}
            </div>
        </div>,
        document.body
    );
};

const SHIPPING_ALERT_SEEN_STORAGE_KEY = 'order_shipping_alert_seen_v1';

const formatNumber = (value) => new Intl.NumberFormat('vi-VN').format(Number(value || 0));
const formatOrderItemQuantity = (value) => {
    const numericValue = Number(typeof value === 'string' ? value.replace(',', '.') : value);
    if (!Number.isFinite(numericValue)) {
        return (String(value ?? '').trim().replace(',', '.').replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '') || '0');
    }

    const roundedValue = Math.round((numericValue + Number.EPSILON) * 1000) / 1000;
    return String(roundedValue);
};
const formatMoney = (value) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(value || 0));
const normalizeWarehouseReplacementText = (value = '') => String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

const resolveWarehouseReplacementNumber = (...values) => {
    for (const value of values) {
        if (value === null || value === undefined || value === '') continue;
        const numericValue = Number(typeof value === 'string' ? value.replace(',', '.') : value);
        if (Number.isFinite(numericValue)) return numericValue;
    }

    return null;
};

const getWarehousePickingLineNumber = (item, index = 0) => {
    const sortOrder = Number(item?.sort_order);
    if (Number.isFinite(sortOrder) && sortOrder > 0) {
        return String(Math.trunc(sortOrder));
    }

    return String((Number(index) || 0) + 1);
};

const getWarehousePickingSourceName = (item) => (
    getOrderItemDisplayName(item, '')
    || getOrderItemCurrentName(item)
    || 'Sản phẩm'
);

const getWarehousePickingSourceSku = (item) => (
    getOrderItemDisplaySku(item, '')
    || getOrderItemCurrentSku(item)
    || ''
);

const getWarehousePickingSourceIdentityKey = (item) => {
    const productId = Number(item?.product_id) || 0;
    const sourceSku = normalizeWarehouseReplacementText(getWarehousePickingSourceSku(item));
    const currentSku = normalizeWarehouseReplacementText(getOrderItemCurrentSku(item));

    if (!sourceSku || !productId || !currentSku || sourceSku === currentSku) {
        return '';
    }

    return `sku:${sourceSku}`;
};

const getWarehousePickingCandidateProductId = (entry) => Number(
    entry?.target_product_id
    ?? entry?.product_id
    ?? entry?.product?.id
    ?? entry?.id
    ?? 0
) || 0;

const getWarehousePickingCandidateName = (entry, fallback = 'Sản phẩm') => String(
    entry?.current_product_name
    ?? entry?.current_actual_product_name
    ?? entry?.display_name
    ?? entry?.name
    ?? entry?.product?.name
    ?? fallback
    ?? 'Sản phẩm'
).trim();

const getWarehousePickingCandidateSku = (entry, fallback = '') => String(
    entry?.current_product_sku
    ?? entry?.current_actual_product_sku
    ?? entry?.display_sku
    ?? entry?.sku
    ?? entry?.product?.sku
    ?? fallback
    ?? ''
).trim();

const getWarehousePickingCandidateKey = (entry) => {
    const identityKey = String(entry?.identity_key || '').trim();
    if (identityKey) return identityKey;

    const productId = getWarehousePickingCandidateProductId(entry);
    if (productId > 0) return `product:${productId}`;

    const sku = normalizeWarehouseReplacementText(getWarehousePickingCandidateSku(entry));
    if (sku) return `sku:${sku}`;

    const name = normalizeWarehouseReplacementText(getWarehousePickingCandidateName(entry, ''));
    return name ? `name:${name}` : '';
};

const getWarehousePickingCandidateLocationText = (entry = {}) => {
    const directLocation = String(
        entry.location_text
        ?? entry.warehouse_location_text
        ?? entry.location
        ?? entry.shelf_location
        ?? ''
    ).trim();
    if (directLocation) return directLocation;

    const locations = Array.isArray(entry.warehouse_locations)
        ? entry.warehouse_locations
        : (Array.isArray(entry.locations) ? entry.locations : []);

    return locations
        .map((location) => String(
            location?.location_text
            ?? location?.display_name
            ?? location?.name
            ?? [location?.warehouse_name, location?.shelf_name, location?.code].filter(Boolean).join(' / ')
            ?? ''
        ).trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(', ');
};

const normalizeWarehousePickingCandidate = (entry, meta = {}) => {
    if (!entry || typeof entry !== 'object') return null;

    const productId = getWarehousePickingCandidateProductId(entry);
    const name = getWarehousePickingCandidateName(entry);
    const sku = getWarehousePickingCandidateSku(entry);
    const key = getWarehousePickingCandidateKey({ ...entry, product_id: productId, name, sku });
    if (!key) return null;

    const availableToSell = resolveWarehouseReplacementNumber(
        entry.available_to_sell,
        entry.computed_stock,
        entry.stock_quantity,
        entry.product?.available_to_sell,
        entry.product?.stock_quantity
    );

    return {
        ...entry,
        ...meta,
        key,
        product_id: productId || null,
        name,
        display_name: name,
        sku,
        display_sku: sku,
        available_to_sell: availableToSell,
        cost_price: resolveWarehouseReplacementNumber(entry.cost_price, entry.replacement_cost_price, entry.product?.cost_price, entry.product?.expected_cost),
        price: resolveWarehouseReplacementNumber(entry.price, entry.list_price, entry.product?.price),
        location_text: getWarehousePickingCandidateLocationText(entry),
    };
};

const getWarehousePickingCandidateIdentityRank = (candidate = {}) => {
    if (!candidate || typeof candidate !== 'object') return 0;
    if (candidate?.is_history_candidate) return 1;
    if (candidate?.is_original_order_product && !candidate?.product?.name && !candidate?.current_product_name) return 2;
    if (
        candidate?.is_manual_search_result
        || candidate?.is_declared_replacement
        || candidate?.is_current_actual_product
        || candidate?.replacement_group_id
        || candidate?.entry_kind === 'product'
        || candidate?.target_product_id
        || candidate?.account_id
        || candidate?.product?.name
    ) {
        return 4;
    }

    return 3;
};

const getWarehousePickingCandidateLastUsedAt = (candidate = {}) => {
    const rawValue = candidate?.last_used_at;
    if (typeof rawValue === 'number' && Number.isFinite(rawValue)) return rawValue;

    const parsedValue = rawValue ? Date.parse(rawValue) : Number.NaN;
    return Number.isFinite(parsedValue) ? parsedValue : 0;
};

const shouldUseIncomingWarehousePickingCandidateIdentity = (current, incoming) => {
    const currentRank = getWarehousePickingCandidateIdentityRank(current);
    const incomingRank = getWarehousePickingCandidateIdentityRank(incoming);
    if (incomingRank !== currentRank) return incomingRank > currentRank;

    return getWarehousePickingCandidateLastUsedAt(incoming) > getWarehousePickingCandidateLastUsedAt(current);
};

const mergeWarehousePickingCandidatePair = (current, incoming) => {
    const useIncomingIdentity = shouldUseIncomingWarehousePickingCandidateIdentity(current, incoming);
    const preferredIdentity = useIncomingIdentity ? incoming : current;
    const secondaryIdentity = useIncomingIdentity ? current : incoming;
    const currentLastUsedAt = getWarehousePickingCandidateLastUsedAt(current);
    const incomingLastUsedAt = getWarehousePickingCandidateLastUsedAt(incoming);
    const lastUsedAt = Math.max(currentLastUsedAt, incomingLastUsedAt) || preferredIdentity?.last_used_at || secondaryIdentity?.last_used_at;

    return {
        ...secondaryIdentity,
        ...preferredIdentity,
        key: current.key,
        id: preferredIdentity?.id ?? secondaryIdentity?.id ?? null,
        product_id: preferredIdentity?.product_id || secondaryIdentity?.product_id || null,
        name: preferredIdentity?.name || secondaryIdentity?.name || 'Sản phẩm',
        display_name: preferredIdentity?.display_name || preferredIdentity?.name || secondaryIdentity?.display_name || secondaryIdentity?.name || 'Sản phẩm',
        sku: preferredIdentity?.sku || secondaryIdentity?.sku || '',
        display_sku: preferredIdentity?.display_sku || preferredIdentity?.sku || secondaryIdentity?.display_sku || secondaryIdentity?.sku || '',
        available_to_sell: preferredIdentity?.available_to_sell ?? secondaryIdentity?.available_to_sell ?? null,
        cost_price: preferredIdentity?.cost_price ?? secondaryIdentity?.cost_price ?? null,
        price: preferredIdentity?.price ?? secondaryIdentity?.price ?? null,
        location_text: preferredIdentity?.location_text || secondaryIdentity?.location_text || '',
        replacement_group_id: preferredIdentity?.replacement_group_id ?? secondaryIdentity?.replacement_group_id,
        is_history_candidate: Boolean(current?.is_history_candidate && incoming?.is_history_candidate),
        is_original_order_product: Boolean(current?.is_original_order_product || incoming?.is_original_order_product),
        is_current_actual_product: Boolean(current?.is_current_actual_product || incoming?.is_current_actual_product),
        is_manual_search_result: Boolean(current?.is_manual_search_result || incoming?.is_manual_search_result),
        is_declared_replacement: Boolean(current?.is_declared_replacement || incoming?.is_declared_replacement),
        ...(lastUsedAt ? { last_used_at: lastUsedAt } : {}),
    };
};

const mergeWarehousePickingCandidates = (...candidateGroups) => {
    const indexByKey = new Map();
    const candidates = [];

    candidateGroups.flat().forEach((entry) => {
        const candidate = normalizeWarehousePickingCandidate(entry);
        if (!candidate?.key) return;

        if (indexByKey.has(candidate.key)) {
            const existingIndex = indexByKey.get(candidate.key);
            candidates[existingIndex] = mergeWarehousePickingCandidatePair(candidates[existingIndex], candidate);
            return;
        }

        indexByKey.set(candidate.key, candidates.length);
        candidates.push(candidate);
    });

    return candidates;
};

const getWarehousePickingHistorySourceKey = (source) => getWarehousePickingCandidateKey(source);

const normalizeWarehousePickingHistoryCandidate = (entry) => normalizeWarehousePickingCandidate(entry, {
    is_history_candidate: true,
});

const refreshWarehousePickingHistoryCandidates = (historyCandidates = [], refreshCandidates = []) => {
    const refreshByKey = new Map(
        mergeWarehousePickingCandidates(refreshCandidates)
            .filter((candidate) => candidate?.key && !candidate?.is_history_candidate)
            .map((candidate) => [candidate.key, candidate])
    );

    return mergeWarehousePickingCandidates(
        (Array.isArray(historyCandidates) ? historyCandidates : []).map((historyCandidate) => {
            const normalizedHistoryCandidate = normalizeWarehousePickingHistoryCandidate(historyCandidate);
            if (!normalizedHistoryCandidate?.key) return null;

            const refreshCandidate = refreshByKey.get(normalizedHistoryCandidate.key);
            if (!refreshCandidate) return normalizedHistoryCandidate;

            return {
                ...normalizedHistoryCandidate,
                ...refreshCandidate,
                is_history_candidate: true,
                last_used_at: normalizedHistoryCandidate.last_used_at,
            };
        }).filter(Boolean)
    ).map((candidate) => ({
        ...candidate,
        is_history_candidate: true,
    }));
};

const getWarehousePickingCandidateProductIds = (candidates = []) => (
    mergeWarehousePickingCandidates(candidates)
        .map((candidate) => Number(candidate?.product_id) || 0)
        .filter((productId, index, productIds) => productId > 0 && productIds.indexOf(productId) === index)
);

const refreshWarehousePickingHistoryCandidatesFromCatalog = async (historyCandidates = []) => {
    const productIds = getWarehousePickingCandidateProductIds(historyCandidates);
    if (productIds.length === 0) return historyCandidates;

    try {
        const response = await productApi.getAll({
            picker: 1,
            replace_picker: 1,
            allow_variants: 1,
            selected_ids: productIds.join(','),
            per_page: Math.max(productIds.length, 5),
        });
        const products = Array.isArray(response.data?.data) ? response.data.data : [];
        const refreshCandidates = products
            .map((product) => normalizeWarehousePickingCandidate(product, { is_catalog_refresh: true }))
            .filter(Boolean);

        return refreshWarehousePickingHistoryCandidates(historyCandidates, refreshCandidates);
    } catch (error) {
        console.error('Cannot refresh warehouse picking history products.', error);
        return historyCandidates;
    }
};

const getWarehousePickingHistoryCandidates = (source) => {
    const sourceKey = getWarehousePickingHistorySourceKey(source);
    if (!sourceKey) return [];

    const store = readWarehousePickingHistoryStore();
    return mergeWarehousePickingCandidates(store[sourceKey] || [])
        .map((candidate) => ({
            ...candidate,
            is_history_candidate: true,
        }));
};

const removeWarehousePickingHistoryCandidate = (source, candidateToRemove) => {
    const sourceKey = getWarehousePickingHistorySourceKey(source);
    const candidateKey = getWarehousePickingCandidateKey(candidateToRemove);
    if (!sourceKey || !candidateKey) return [];

    const store = readWarehousePickingHistoryStore();
    const nextEntries = mergeWarehousePickingCandidates(store[sourceKey] || [])
        .filter((candidate) => candidate.key !== candidateKey)
        .slice(0, WAREHOUSE_PICKING_HISTORY_LIMIT);

    if (nextEntries.length > 0) {
        store[sourceKey] = nextEntries;
    } else {
        delete store[sourceKey];
    }

    writeWarehousePickingHistoryStore(store);
    return nextEntries.map((candidate) => ({
        ...candidate,
        is_history_candidate: true,
    }));
};

const persistWarehousePickingHistoryCandidates = (source, candidates = []) => {
    const sourceKey = getWarehousePickingHistorySourceKey(source);
    const sourceCandidateKey = getWarehousePickingCandidateKey(source);
    if (!sourceKey) return [];

    const nextCandidates = mergeWarehousePickingCandidates(candidates)
        .filter((candidate) => candidate.key && candidate.key !== sourceCandidateKey)
        .slice(0, WAREHOUSE_PICKING_HISTORY_LIMIT);
    if (nextCandidates.length === 0) return getWarehousePickingHistoryCandidates(source);

    const store = readWarehousePickingHistoryStore();
    const currentEntries = mergeWarehousePickingCandidates(store[sourceKey] || []);
    const nextKeys = new Set(nextCandidates.map((candidate) => candidate.key));

    store[sourceKey] = mergeWarehousePickingCandidates(
        nextCandidates.map((candidate) => ({
            ...candidate,
            is_history_candidate: true,
            last_used_at: Date.now(),
        })),
        currentEntries.filter((candidate) => !nextKeys.has(candidate.key))
    ).slice(0, WAREHOUSE_PICKING_HISTORY_LIMIT);

    writeWarehousePickingHistoryStore(store);
    return getWarehousePickingHistoryCandidates(source);
};

const persistWarehousePickingHistoryFromRows = (rows = []) => {
    if (!Array.isArray(rows) || rows.length === 0) return;

    const usedAt = Date.now();

    rows.forEach((row) => {
        if (!row || isWarehousePickingRowUsingOriginal(row)) return;

        const selectedCandidate = getWarehousePickingSelectedCandidate(row);
        const historyCandidate = normalizeWarehousePickingHistoryCandidate({
            ...selectedCandidate,
            last_used_at: usedAt,
        });

        if (!historyCandidate?.key || historyCandidate.key === row.original_key) return;
        persistWarehousePickingHistoryCandidates(row.original, [historyCandidate]);
    });
};

const mergeWarehousePickingHistoryPairsIntoRows = (rows = [], pairs = [], { persist = false } = {}) => {
    const normalizedRows = Array.isArray(rows) ? rows : [];
    const usedAt = Date.now();
    const existingHistoryBySourceKey = new Map();
    const pairGroupsBySourceKey = new Map();

    normalizedRows.forEach((row) => {
        const sourceKey = getWarehousePickingHistorySourceKey(row?.original);
        if (!sourceKey) return;

        existingHistoryBySourceKey.set(sourceKey, mergeWarehousePickingCandidates(
            existingHistoryBySourceKey.get(sourceKey) || [],
            row?.history_candidates || [],
            getWarehousePickingHistoryCandidates(row?.original)
        ));
    });

    (Array.isArray(pairs) ? pairs : []).forEach((pair) => {
        const source = pair?.source || pair?.row?.original || null;
        const candidate = normalizeWarehousePickingHistoryCandidate({
            ...(pair?.candidate || pair?.replacementCandidate || {}),
            last_used_at: usedAt,
        });
        const sourceKey = getWarehousePickingHistorySourceKey(source);
        const sourceCandidateKey = getWarehousePickingCandidateKey(source);

        if (!sourceKey || !candidate?.key || candidate.key === sourceCandidateKey) return;

        if (!pairGroupsBySourceKey.has(sourceKey)) {
            pairGroupsBySourceKey.set(sourceKey, { source, candidates: [] });
        }
        pairGroupsBySourceKey.get(sourceKey).candidates.push(candidate);
    });

    if (pairGroupsBySourceKey.size === 0) return normalizedRows;

    const historyBySourceKey = new Map();
    pairGroupsBySourceKey.forEach(({ source, candidates }, sourceKey) => {
        const nextHistory = persist
            ? persistWarehousePickingHistoryCandidates(source, candidates)
            : mergeWarehousePickingCandidates(
                candidates.map((candidate) => ({
                    ...candidate,
                    is_history_candidate: true,
                    last_used_at: usedAt,
                })),
                existingHistoryBySourceKey.get(sourceKey) || []
            ).slice(0, WAREHOUSE_PICKING_HISTORY_LIMIT).map((candidate) => ({
                ...candidate,
                is_history_candidate: true,
            }));

        historyBySourceKey.set(sourceKey, nextHistory);
    });

    return normalizedRows.map((row) => {
        const sourceKey = getWarehousePickingHistorySourceKey(row?.original);
        const historyCandidates = historyBySourceKey.get(sourceKey);
        if (!historyCandidates) return row;

        return {
            ...row,
            history_candidates: historyCandidates,
            candidates: mergeWarehousePickingCandidates(row?.candidates || [], historyCandidates),
        };
    });
};

const buildWarehousePickingOriginalCandidate = (item) => normalizeWarehousePickingCandidate({
    identity_key: getWarehousePickingSourceIdentityKey(item) || undefined,
    product_id: Number(item?.product_id) || 0,
    id: Number(item?.product_id) || 0,
    name: getWarehousePickingSourceName(item),
    sku: getWarehousePickingSourceSku(item),
    category_id: item?.category_id ?? item?.product?.category_id ?? item?.product_category_id,
    product_category_id: item?.product_category_id ?? item?.product?.category_id ?? item?.category_id,
    attributes_map: item?.attributes_map ?? item?.product?.attributes_map ?? item?.attributes ?? item?.product?.attributes,
    attribute_values: item?.attribute_values ?? item?.product?.attribute_values,
    cost_price: item?.cost_price ?? item?.product?.cost_price ?? item?.product?.expected_cost,
    price: item?.price,
    available_to_sell: item?.product?.available_to_sell ?? item?.product?.stock_quantity ?? item?.product?.computed_stock,
    unit_name: item?.unit_name ?? item?.product?.unit?.name,
}, {
    is_original_order_product: true,
});

const buildWarehousePickingActualCandidate = (item) => {
    if (!hasOrderItemActualProductOverride(item)) return null;

    const actualProduct = item?.actual_product || item?.actualProduct || {};

    return normalizeWarehousePickingCandidate({
        ...actualProduct,
        product_id: Number(item?.actual_product_id) || Number(actualProduct?.id) || 0,
        id: Number(item?.actual_product_id) || Number(actualProduct?.id) || 0,
        name: getOrderItemCurrentActualName(item) || getOrderItemActualDisplayName(item, actualProduct?.name || ''),
        sku: getOrderItemCurrentActualSku(item) || getOrderItemActualDisplaySku(item, actualProduct?.sku || ''),
        cost_price: actualProduct?.cost_price ?? actualProduct?.expected_cost ?? item?.cost_price,
        price: item?.price,
        available_to_sell: actualProduct?.available_to_sell ?? actualProduct?.stock_quantity ?? actualProduct?.computed_stock,
    }, {
        is_current_actual_product: true,
    });
};

const getWarehousePickingSelectedCandidate = (row) => (
    row?.candidates?.find((candidate) => candidate.key === row.selected_key)
    || row?.original
    || null
);

const areWarehousePickingCandidatesSameProduct = (left, right) => {
    if (!left || !right) return false;

    const leftProductId = getWarehousePickingCandidateProductId(left);
    const rightProductId = getWarehousePickingCandidateProductId(right);
    if (leftProductId > 0 && rightProductId > 0 && leftProductId === rightProductId) {
        return true;
    }

    const leftSku = normalizeWarehouseReplacementText(getWarehousePickingCandidateSku(left));
    const rightSku = normalizeWarehouseReplacementText(getWarehousePickingCandidateSku(right));

    return Boolean(leftSku && rightSku && leftSku === rightSku);
};

const isWarehousePickingCandidateOriginalForRow = (row, candidate) => {
    if (!row || !candidate) return false;
    if (candidate?.key && row?.original_key && candidate.key === row.original_key) return true;

    return areWarehousePickingCandidatesSameProduct(candidate, row.original);
};

const isWarehousePickingRowUsingOriginal = (row) => (
    !row?.selected_key
    || row.selected_key === row.original_key
    || isWarehousePickingCandidateOriginalForRow(row, getWarehousePickingSelectedCandidate(row))
);

const EMPTY_WAREHOUSE_PICKING_DECLARATION_PROMPT = {
    open: false,
    rowId: '',
    source: null,
    candidate: null,
    askKey: '',
    pairs: [],
    submitting: false,
};
const WAREHOUSE_PICKING_REPLACEMENT_HISTORY_KEY = '__warehousePickingReplacementOpen';
const WAREHOUSE_PICKING_REPLACEMENT_TAB_LINE = 'line';
const WAREHOUSE_PICKING_REPLACEMENT_TAB_CATEGORY_GROUP = 'category_group';
const WAREHOUSE_PICKING_CATEGORY_GROUP_MAX_PRODUCT_PAGES = 8;
const WAREHOUSE_PICKING_CATEGORY_GROUP_STYLE_WORDS = new Set([
    'men', 'mau', 'mau1', 'mau2', 'lam', 'ran', 'vang', 'anh', 'kim',
    'xanh', 'do', 'nau', 'trang', 'den', 'hong', 'ngoc', 'hoang', 'thach',
]);
const WAREHOUSE_PICKING_CATEGORY_GROUP_GENERIC_WORDS = new Set([
    'san', 'pham', 'loai', 'kieu', 'mau', 'so', 'dong', 'hang', 'mac',
    'dinh', 'combo', 'set', 'bo', 'cai', 'chiec', 'cao', 'thap', 'nho',
    'lon', 'phi', 'ph', 'cm',
]);
const WAREHOUSE_PICKING_CATEGORY_GROUP_TYPE_PHRASES = [
    ['chan de bat huong', 'Đế bát hương', 'de_bat_huong'],
    ['de bat huong', 'Đế bát hương', 'de_bat_huong'],
    ['bat huong', 'Bát hương', 'bat_huong'],
    ['bat tra sam', 'Bát trà sâm', 'bat_tra_sam'],
    ['bat sam', 'Bát sâm', 'bat_sam'],
    ['bat com', 'Bát cơm', 'bat_com'],
    ['am tra', 'Ấm trà', 'am_tra'],
    ['am chen', 'Ấm chén', 'am_chen'],
    ['lo huong', 'Lọ hương', 'lo_huong'],
    ['ong huong', 'Ống hương', 'ong_huong'],
    ['mam bong', 'Mâm bồng', 'mam_bong'],
    ['mam ngu qua', 'Mâm ngũ quả', 'mam_ngu_qua'],
    ['ky ngai chen', 'Kỷ ngai chén', 'ky_ngai_chen'],
    ['ky ngai', 'Kỷ ngai', 'ky_ngai'],
    ['ngai chen', 'Ngai chén', 'ngai_chen'],
    ['choe', 'Chóe', 'choe'],
    ['den dau', 'Đèn', 'den'],
    ['den', 'Đèn', 'den', true],
    ['nam ruou', 'Nậm', 'nam'],
    ['nam', 'Nậm', 'nam', true],
    ['lo luong', 'Lọ lượn', 'lo_luong'],
    ['lo hoa', 'Lọ hoa', 'lo_hoa'],
    ['loc binh', 'Lộc bình', 'loc_binh'],
    ['luc binh', 'Lục bình', 'luc_binh'],
    ['dia cau', 'Đĩa', 'dia'],
    ['dia', 'Đĩa', 'dia', true],
    ['bo dua', 'Bộ đũa', 'bo_dua'],
    ['chen', 'Chén', 'chen', true],
    ['bat', 'Bát', 'bat', true],
];

const compactWarehousePickingGroupText = (value = '') => normalizeWarehouseReplacementText(value).replace(/\s+/g, '');

const resolveWarehousePickingCategoryRows = (payload) => {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.categories)) return payload.categories;
    return [];
};

const flattenWarehousePickingCategoryOptions = (categories = [], depth = 0, ancestors = []) => {
    const rows = [];

    (Array.isArray(categories) ? categories : []).forEach((category) => {
        if (!category || typeof category !== 'object') return;

        const name = String(category?.name || '').trim();
        const pathParts = [...ancestors, name].filter(Boolean);
        rows.push({
            ...category,
            id: Number(category?.id) || category?.id,
            depth,
            name,
            path: pathParts.join(' / '),
        });
        rows.push(...flattenWarehousePickingCategoryOptions(category?.children || [], depth + 1, pathParts));
    });

    return rows;
};

const buildWarehousePickingCategoryWordSet = (...categories) => {
    const words = new Set();

    categories.forEach((category) => {
        [
            category?.name,
            category?.path,
            category?.slug,
        ].filter(Boolean).forEach((value) => {
            normalizeWarehouseReplacementText(value)
                .split(/\s+/)
                .filter(Boolean)
                .forEach((word) => {
                    if (/^\d+$/.test(word) && Number(word) > 9) return;
                    words.add(word);
                });
        });
    });

    return words;
};

const parseWarehousePickingGroupAttributeValues = (value) => {
    if (Array.isArray(value)) {
        return value.flatMap(parseWarehousePickingGroupAttributeValues);
    }

    if (value && typeof value === 'object') {
        if (value.value !== undefined) return parseWarehousePickingGroupAttributeValues(value.value);
        if (value.name !== undefined) return parseWarehousePickingGroupAttributeValues(value.name);
        if (value.label !== undefined) return parseWarehousePickingGroupAttributeValues(value.label);

        return Object.values(value).flatMap(parseWarehousePickingGroupAttributeValues);
    }

    return String(value ?? '')
        .split(/[,\n|/]+/)
        .map(normalizeWarehouseReplacementText)
        .filter(Boolean);
};

const buildWarehousePickingGroupAttributeMap = (entry = {}) => {
    const result = {};
    const directMap = entry?.attributes_map
        || entry?.attribute_map
        || entry?.attributes
        || entry?.product?.attributes_map
        || entry?.product?.attribute_map
        || entry?.product?.attributes
        || {};

    if (directMap && typeof directMap === 'object' && !Array.isArray(directMap)) {
        Object.entries(directMap).forEach(([attributeId, value]) => {
            const values = parseWarehousePickingGroupAttributeValues(value);
            if (values.length > 0) result[String(attributeId)] = values;
        });
    }

    const attributeValues = Array.isArray(entry?.attribute_values)
        ? entry.attribute_values
        : (Array.isArray(entry?.product?.attribute_values) ? entry.product.attribute_values : []);
    attributeValues.forEach((attributeValue) => {
        const attributeId = attributeValue?.attribute_id ?? attributeValue?.id;
        if (attributeId == null) return;

        const values = parseWarehousePickingGroupAttributeValues(
            attributeValue?.value ?? attributeValue?.name ?? attributeValue?.label
        );
        if (values.length > 0) result[String(attributeId)] = values;
    });

    return result;
};

const getWarehousePickingGroupCategoryId = (entry = {}) => String(
    entry?.category_id
    ?? entry?.product_category_id
    ?? entry?.product?.category_id
    ?? entry?.product?.product_category_id
    ?? ''
).trim();

const extractWarehousePickingGroupType = (text = '') => {
    const normalized = normalizeWarehouseReplacementText(text);
    const matched = WAREHOUSE_PICKING_CATEGORY_GROUP_TYPE_PHRASES.find(([phrase, , , prefixOnly = false]) => {
        const normalizedPhrase = normalizeWarehouseReplacementText(phrase);
        if (!normalizedPhrase) return false;

        const startsAsProductType = normalized === normalizedPhrase
            || normalized.startsWith(normalizedPhrase + ' ')
            || normalized.startsWith('bo ' + normalizedPhrase + ' ');

        return prefixOnly
            ? startsAsProductType
            : startsAsProductType || normalized.includes(' ' + normalizedPhrase + ' ');
    });

    return matched
        ? { key: matched[2] || normalizeWarehouseReplacementText(matched[0]).replace(/\s+/g, '_'), label: matched[1] }
        : { key: '', label: '' };
};

const extractWarehousePickingGroupDimensions = (...values) => {
    const dimensions = new Set();

    values.forEach((value, valueIndex) => {
        const normalized = normalizeWarehouseReplacementText(value);
        if (!normalized) return;

        let matched = null;
        const phiPattern = /\b(?:phi|ph|p)\s*0*([0-9]{1,3})\b/g;
        while ((matched = phiPattern.exec(normalized)) !== null) {
            dimensions.add(`phi${Number(matched[1])}`);
        }

        const cmPattern = /\b0*([0-9]{1,3})\s*(?:cm|centimet)\b/g;
        while ((matched = cmPattern.exec(normalized)) !== null) {
            dimensions.add(`cm${Number(matched[1])}`);
        }

        const sizePattern = /\bs\s*0*([0-9]{1,2})\b/g;
        while ((matched = sizePattern.exec(normalized)) !== null) {
            dimensions.add(`s${Number(matched[1])}`);
        }

        const pairPattern = /\b0*([0-9]{1,3})\s*x\s*0*([0-9]{1,3})\b/g;
        while ((matched = pairPattern.exec(normalized)) !== null) {
            dimensions.add(`${Number(matched[1])}x${Number(matched[2])}`);
        }

        if (valueIndex === 0) {
            const standaloneSizePattern = /\b0*([1-9][0-9])\b/g;
            while ((matched = standaloneSizePattern.exec(normalized)) !== null) {
                dimensions.add(`n${Number(matched[1])}`);
            }
        }
    });

    return Array.from(dimensions).sort();
};

const buildWarehousePickingGroupDimensionNumberKey = (dimensions = []) => Array.from(new Set(
    (Array.isArray(dimensions) ? dimensions : [])
        .map((dimension) => String(dimension).match(/[0-9]+/g)?.join('x') || '')
        .filter(Boolean)
)).sort((left, right) => Number(left.split('x')[0]) - Number(right.split('x')[0])).join('_');

const stripWarehousePickingGroupWords = (value, categoryWords = new Set()) => (
    normalizeWarehouseReplacementText(value)
        .split(/\s+/)
        .filter((word) => (
            word
            && !categoryWords.has(word)
            && !WAREHOUSE_PICKING_CATEGORY_GROUP_STYLE_WORDS.has(word)
            && !WAREHOUSE_PICKING_CATEGORY_GROUP_GENERIC_WORDS.has(word)
            && !/^mau[0-9]+$/.test(word)
        ))
        .join(' ')
);

const buildWarehousePickingGroupIdentity = (entry, { categoryWords = new Set() } = {}) => {
    const attributeMap = buildWarehousePickingGroupAttributeMap(entry);
    const name = getWarehousePickingCandidateName(entry);
    const sku = getWarehousePickingCandidateSku(entry);
    const attributeText = Object.values(attributeMap).flat().join(' ');
    const combinedText = [name, sku, attributeText].filter(Boolean).join(' ');
    const strippedName = stripWarehousePickingGroupWords(name, categoryWords);
    const strippedSku = stripWarehousePickingGroupWords(sku, categoryWords);
    const type = extractWarehousePickingGroupType(combinedText);
    const dimensions = extractWarehousePickingGroupDimensions(name, sku, attributeText);
    const dimensionNumberKey = buildWarehousePickingGroupDimensionNumberKey(dimensions);
    const coreTokens = Array.from(new Set(
        strippedName
            .split(/\s+/)
            .filter((token) => token && !/^[0-9]+$/.test(token))
    ));
    const fallbackCore = coreTokens.slice(0, 5).join('_');
    const primaryKey = [
        type.key || fallbackCore,
        dimensionNumberKey || compactWarehousePickingGroupText(strippedSku) || fallbackCore,
    ].filter(Boolean).join('|');

    return {
        type,
        dimensionNumberKey,
        strippedCompactName: compactWarehousePickingGroupText(strippedName),
        strippedCompactSku: compactWarehousePickingGroupText(strippedSku),
        primaryKey,
        attributeMap,
        tokens: coreTokens,
    };
};

const isWarehousePickingGroupStyleAttribute = (attribute) => {
    const normalized = normalizeWarehouseReplacementText([
        attribute?.name,
        attribute?.code,
    ].filter(Boolean).join(' '));

    return [
        'men',
        'mau',
        'color',
        'glaze',
        'hoa van',
        'bo suu tap',
        'dong mau',
        'loai men',
    ].some((keyword) => normalized.includes(keyword));
};

const warehousePickingGroupValuesIntersect = (left = [], right = []) => {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length === 0 || right.length === 0) {
        return false;
    }

    const rightSet = new Set(right);
    return left.some((value) => value && rightSet.has(value));
};

const scoreWarehousePickingGroupCandidate = (source, candidate, context = {}) => {
    const sourceIdentity = buildWarehousePickingGroupIdentity(source, context);
    const candidateIdentity = buildWarehousePickingGroupIdentity(candidate, context);
    const attributeById = context.attributeById || {};
    let score = 0;
    const reasons = [];

    if (
        sourceIdentity.type.key
        && candidateIdentity.type.key
        && sourceIdentity.type.key !== candidateIdentity.type.key
    ) {
        return {
            sourceIdentity,
            candidateIdentity,
            score: Number.NEGATIVE_INFINITY,
            reasons: ['khác loại sản phẩm'],
        };
    }

    if (sourceIdentity.primaryKey && sourceIdentity.primaryKey === candidateIdentity.primaryKey) {
        score += 7000;
        reasons.push('trùng loại + kích thước');
    }

    if (sourceIdentity.type.key && sourceIdentity.type.key === candidateIdentity.type.key) {
        score += 2400;
        reasons.push(sourceIdentity.type.label || 'trùng loại sản phẩm');
    } else if (sourceIdentity.type.key || candidateIdentity.type.key) {
        score -= 1800;
    }

    if (sourceIdentity.dimensionNumberKey) {
        const sourceNumbers = sourceIdentity.dimensionNumberKey.split('_').filter(Boolean);
        const candidateNumbers = new Set(candidateIdentity.dimensionNumberKey.split('_').filter(Boolean));
        const matchedNumbers = sourceNumbers.filter((value) => candidateNumbers.has(value));
        if (matchedNumbers.length === sourceNumbers.length) {
            score += 2600;
            reasons.push(`trùng size ${matchedNumbers.join(', ')}`);
        } else if (matchedNumbers.length > 0) {
            score += 900;
            reasons.push(`gần đúng size ${matchedNumbers.join(', ')}`);
        } else {
            score -= 2400;
        }
    }

    if (
        sourceIdentity.strippedCompactSku
        && candidateIdentity.strippedCompactSku
        && sourceIdentity.strippedCompactSku === candidateIdentity.strippedCompactSku
    ) {
        score += 1800;
        reasons.push('trùng mã lõi SKU');
    }

    if (
        sourceIdentity.strippedCompactName
        && candidateIdentity.strippedCompactName
        && sourceIdentity.strippedCompactName === candidateIdentity.strippedCompactName
    ) {
        score += 1400;
        reasons.push('trùng tên lõi');
    }

    Object.entries(sourceIdentity.attributeMap).forEach(([attributeId, sourceValues]) => {
        const attribute = attributeById[String(attributeId)];
        if (isWarehousePickingGroupStyleAttribute(attribute)) return;

        const candidateValues = candidateIdentity.attributeMap[String(attributeId)];
        if (!candidateValues || candidateValues.length === 0) return;

        if (warehousePickingGroupValuesIntersect(sourceValues, candidateValues)) {
            score += 600;
        } else {
            score -= 500;
        }
    });

    if (sourceIdentity.tokens.length > 0 && candidateIdentity.tokens.length > 0) {
        const candidateTokenSet = new Set(candidateIdentity.tokens);
        const overlap = sourceIdentity.tokens.filter((token) => candidateTokenSet.has(token));
        const ratio = overlap.length / sourceIdentity.tokens.length;
        score += Math.round(ratio * 900);
        if (ratio >= 0.8) {
            reasons.push('tên lõi gần giống');
        }
    }

    const sourceProductId = getWarehousePickingCandidateProductId(source);
    const candidateProductId = getWarehousePickingCandidateProductId(candidate);
    if (sourceProductId > 0 && sourceProductId === candidateProductId) {
        score -= 5000;
    }

    return {
        sourceIdentity,
        candidateIdentity,
        score,
        reasons: Array.from(new Set(reasons)).slice(0, 3),
    };
};

const isSelectableWarehousePickingGroupProduct = (product) => (
    product
    && normalizeWarehouseReplacementText(product?.type) !== 'configurable'
    && normalizeWarehouseReplacementText(product?.type) !== 'variable'
    && !product?.has_variations
);

const findWarehousePickingCategoryGroupReplacement = (source, candidates = [], context = {}) => {
    const scored = (Array.isArray(candidates) ? candidates : [])
        .filter(isSelectableWarehousePickingGroupProduct)
        .map((candidate) => ({
            product: candidate,
            ...scoreWarehousePickingGroupCandidate(source, candidate, context),
        }))
        .sort((left, right) => right.score - left.score);

    const best = scored[0] || null;
    const second = scored[1] || null;
    if (!best || best.score < 2200) {
        return {
            product: null,
            status: 'missing',
            statusLabel: 'Không tìm thấy',
            confidence: 0,
            reasons: [],
            score: best?.score || 0,
            competingProduct: second?.product || null,
        };
    }

    const margin = best.score - (second?.score || 0);
    const exactPrimaryKey = best.sourceIdentity.primaryKey
        && best.sourceIdentity.primaryKey === best.candidateIdentity.primaryKey;
    const highConfidence = best.score >= 7200 && exactPrimaryKey && margin >= 500;

    return {
        product: best.product,
        status: highConfidence ? 'matched' : 'review',
        statusLabel: highConfidence ? 'Tìm thấy chuẩn' : 'Cần kiểm tra',
        confidence: highConfidence ? 95 : Math.max(55, Math.min(82, Math.round(best.score / 100))),
        reasons: best.reasons,
        score: best.score,
        competingProduct: second?.product || null,
    };
};

const getWarehousePickingCategoryGroupMostCommonCategoryId = (rows = []) => {
    const counts = new Map();

    (Array.isArray(rows) ? rows : []).forEach((row) => {
        const categoryId = getWarehousePickingGroupCategoryId(row?.original);
        if (!categoryId) return;
        counts.set(categoryId, (counts.get(categoryId) || 0) + 1);
    });

    return Array.from(counts.entries())
        .sort((left, right) => right[1] - left[1])
        .map(([categoryId]) => categoryId)[0] || '';
};

const fetchWarehousePickingCategoryGroupProducts = async (categoryId, signal) => {
    const rows = [];
    let page = 1;
    let lastPage = 1;

    do {
        const response = await productApi.getAll({
            picker: 1,
            replace_picker: 1,
            allow_variants: 1,
            category_id: categoryId,
            per_page: 200,
            page,
            _warehouse_category_group_replace: `${Date.now()}-${page}`,
        }, signal);
        const payload = response.data || {};
        const pageRows = Array.isArray(payload.data) ? payload.data : [];
        rows.push(...pageRows.map((entry) => normalizeWarehousePickingCandidate(entry, {
            is_manual_search_result: true,
        })).filter(Boolean));
        lastPage = Math.max(1, Number(payload.last_page || 1));
        page += 1;
    } while (page <= lastPage && page <= WAREHOUSE_PICKING_CATEGORY_GROUP_MAX_PRODUCT_PAGES);

    return rows;
};

const applyWarehousePickingCategoryGroupPreviewRows = (rows = [], previewRows = []) => {
    const replacementByRowId = new Map(
        (Array.isArray(previewRows) ? previewRows : [])
            .map((previewRow) => [
                previewRow?.rowId,
                normalizeWarehousePickingCandidate(previewRow?.replacementCandidate, {
                    is_manual_search_result: true,
                }),
            ])
            .filter(([, candidate]) => candidate?.key)
    );

    if (replacementByRowId.size === 0) return rows;

    return (Array.isArray(rows) ? rows : []).map((row) => {
        const replacementCandidate = replacementByRowId.get(row?.row_id);
        if (!replacementCandidate?.key) return row;

        return {
            ...row,
            candidates: mergeWarehousePickingCandidates(row?.candidates || [], [replacementCandidate]),
            selected_key: replacementCandidate.key,
        };
    });
};

const cloneWarehousePickingReplacementRowSnapshot = (row = {}) => {
    if (!row || typeof row !== 'object') {
        return {};
    }

    if (typeof structuredClone === 'function') {
        try {
            return structuredClone(row);
        } catch {
            // Fall back for row snapshots that include non-cloneable fields.
        }
    }

    return JSON.parse(JSON.stringify(row));
};

const getWarehousePickingDeclarationAskKey = (row, candidate) => {
    const sourceKey = row?.original_key || getWarehousePickingCandidateKey(row?.original);
    const candidateKey = getWarehousePickingCandidateKey(candidate);

    if (!sourceKey || !candidateKey || sourceKey === candidateKey) return '';

    return `${sourceKey}=>${candidateKey}`;
};

const isWarehousePickingCandidateDeclaredForRow = (row, candidate) => {
    const candidateKey = getWarehousePickingCandidateKey(candidate);
    if (!candidateKey || candidateKey === row?.original_key) return true;

    if (candidate?.is_declared_replacement) {
        return true;
    }

    return (Array.isArray(row?.candidates) ? row.candidates : []).some((entry) => {
        const entryKey = getWarehousePickingCandidateKey(entry);

        return entryKey === candidateKey && (entry?.is_declared_replacement || entry?.replacement_group_id);
    });
};

const shouldAskToDeclareWarehousePickingCandidate = (row, candidate, dismissedAskKeys) => {
    const askKey = getWarehousePickingDeclarationAskKey(row, candidate);
    if (!askKey || dismissedAskKeys?.has?.(askKey)) return false;

    const sourceSku = String(row?.original?.sku || '').trim();
    const candidateSku = String(candidate?.sku || '').trim();
    if (!sourceSku || !candidateSku || normalizeWarehouseReplacementText(sourceSku) === normalizeWarehouseReplacementText(candidateSku)) {
        return false;
    }

    return !isWarehousePickingCandidateDeclaredForRow(row, candidate);
};

const buildWarehousePickingRowSearchText = (row) => normalizeWarehouseReplacementText([
    row?.line_number,
    row?.order_number,
    row?.original?.name,
    row?.original?.sku,
    getWarehousePickingSelectedCandidate(row)?.name,
    getWarehousePickingSelectedCandidate(row)?.sku,
].filter(Boolean).join(' '));

const buildWarehousePickingFallbackReplacementCandidates = (groups = [], sku = '') => {
    const skuKey = normalizeWarehouseReplacementText(sku);
    if (!skuKey) return [];

    const matchedGroup = (Array.isArray(groups) ? groups : []).find((group) => (
        (Array.isArray(group?.items) ? group.items : []).some((item) => (
            normalizeWarehouseReplacementText(getWarehousePickingCandidateSku(item)) === skuKey
        ))
    ));

    return matchedGroup ? mergeWarehousePickingCandidates(matchedGroup.items || []) : [];
};

const buildWarehousePickingRowsForOrders = async (ordersForPicking = []) => {
    const rows = [];

    for (const order of ordersForPicking) {
        const items = Array.isArray(order?.items) ? order.items : [];
        const orderRows = await Promise.all(items.map(async (item, index) => {
            const original = buildWarehousePickingOriginalCandidate(item);
            if (!original) return null;

            const currentActual = buildWarehousePickingActualCandidate(item);
            const productId = Number(item?.product_id) || 0;
            const sku = getWarehousePickingSourceSku(item);
            let historyCandidates = getWarehousePickingHistoryCandidates(original);
            let lookupCandidates = [];

            try {
                const response = await productReplacementApi.lookup({
                    product_id: sku ? undefined : (productId || undefined),
                    sku: sku || undefined,
                    locked_price: resolveWarehouseReplacementNumber(item?.price) ?? 0,
                    quantity: resolveWarehouseReplacementNumber(item?.quantity) ?? 1,
                });
                const payload = response.data?.data || {};
                const suggestions = Array.isArray(payload.suggestions)
                    ? payload.suggestions
                    : (Array.isArray(payload.alternatives) ? payload.alternatives : []);

                lookupCandidates = mergeWarehousePickingCandidates(
                    payload.product ? [{ ...payload.product, is_original_order_product: true }] : [],
                    suggestions
                );
            } catch (error) {
                console.error('Cannot load warehouse picking replacements.', error);
            }

            if (lookupCandidates.length <= 1 && sku) {
                try {
                    const response = await productReplacementApi.getAll({
                        per_page: 10,
                        search: sku,
                    });
                    lookupCandidates = mergeWarehousePickingCandidates(
                        lookupCandidates,
                        buildWarehousePickingFallbackReplacementCandidates(response.data?.data || [], sku)
                    );
                } catch (error) {
                    console.error('Cannot load warehouse picking replacement fallback.', error);
                }
            }

            historyCandidates = refreshWarehousePickingHistoryCandidates(
                await refreshWarehousePickingHistoryCandidatesFromCatalog(historyCandidates),
                [original, currentActual, lookupCandidates]
            );

            const candidates = mergeWarehousePickingCandidates(
                [original],
                currentActual ? [currentActual] : [],
                lookupCandidates,
                historyCandidates
            );
            const preferredKey = currentActual?.key || original.key;
            const selectedKey = candidates.some((candidate) => candidate.key === preferredKey)
                ? preferredKey
                : original.key;

            return {
                row_id: `${order.id || 'order'}-${item?.id || index}`,
                order_id: order.id,
                order_number: order.order_number || `Đơn #${order.id}`,
                item_id: item?.id || null,
                item_index: index,
                line_number: getWarehousePickingLineNumber(item, index),
                quantity: item?.quantity,
                original,
                original_key: original.key,
                candidates,
                history_candidates: historyCandidates,
                selected_key: selectedKey,
            };
        }));

        rows.push(...orderRows.filter(Boolean));
    }

    return rows;
};

const resolveWarehousePickingPayloadCostPrice = (item, useOriginalProduct) => {
    if (!useOriginalProduct) {
        return undefined;
    }

    const itemCost = resolveWarehouseReplacementNumber(item?.cost_price);
    return itemCost !== null ? itemCost : undefined;
};

const buildWarehousePickingOrderItemPayload = (item, row, index) => {
    const selectedCandidate = getWarehousePickingSelectedCandidate(row);
    const productId = Number(item?.product_id) || 0;
    const selectedProductId = Number(selectedCandidate?.product_id) || 0;
    const useOriginalProduct = !selectedProductId
        || selectedProductId === productId
        || isWarehousePickingCandidateOriginalForRow(row, selectedCandidate);
    const costPrice = resolveWarehousePickingPayloadCostPrice(item, useOriginalProduct);
    const options = item?.options && typeof item.options === 'object' && Object.keys(item.options).length > 0
        ? item.options
        : undefined;
    const orderedName = getWarehousePickingSourceName(item) || selectedCandidate?.name || '';
    const orderedSku = getWarehousePickingSourceSku(item);

    return {
        product_id: productId,
        actual_product_id: useOriginalProduct ? undefined : selectedProductId,
        sort_order: index + 1,
        quantity: Math.max(0, resolveWarehouseReplacementNumber(item?.quantity) ?? 0),
        price: Math.max(0, resolveWarehouseReplacementNumber(item?.price) ?? 0),
        cost_price: costPrice,
        name: orderedName,
        sku: orderedSku,
        actual_name: useOriginalProduct ? undefined : selectedCandidate?.name,
        actual_sku: useOriginalProduct ? undefined : selectedCandidate?.sku,
        product_source_account_id: item?.product_source_account_id || undefined,
        inventory_source_account_id: useOriginalProduct
            ? (item?.product_source_account_id || undefined)
            : (selectedCandidate?.account_id || item?.inventory_source_account_id || undefined),
        options,
    };
};

const getWarehousePickingCandidateLabel = (candidate) => [
    candidate?.name,
    candidate?.sku,
].filter(Boolean).join(' - ') || 'Chọn sản phẩm';

const WAREHOUSE_PICKING_CANDIDATE_TAB_PRODUCTS = 'products';
const WAREHOUSE_PICKING_CANDIDATE_TAB_HISTORY = 'history';

const buildWarehousePickingCandidateSearchText = (candidate, row, index = 0) => normalizeWarehouseReplacementText([
    row?.line_number,
    index + 1,
    candidate?.name,
    candidate?.sku,
    row?.original?.name,
    row?.original?.sku,
].filter(Boolean).join(' '));

const WarehousePickingCandidateCombobox = ({
    row,
    saving,
    onSelectCandidate,
    autoOpenToken = 0,
}) => {
    const rootRef = useRef(null);
    const inputRef = useRef(null);
    const selectedCandidate = getWarehousePickingSelectedCandidate(row);
    const selectedLabel = getWarehousePickingCandidateLabel(selectedCandidate);
    const [query, setQuery] = useState(selectedLabel);
    const [open, setOpen] = useState(false);
    const [highlightIndex, setHighlightIndex] = useState(0);
    const [manualCandidates, setManualCandidates] = useState([]);
    const [manualLoading, setManualLoading] = useState(false);
    const [historyCandidates, setHistoryCandidates] = useState(() => getWarehousePickingHistoryCandidates(row?.original));
    const [activeTab, setActiveTab] = useState(WAREHOUSE_PICKING_CANDIDATE_TAB_PRODUCTS);
    const normalizedQuery = normalizeWarehouseReplacementText(query);
    const usingOriginal = isWarehousePickingRowUsingOriginal(row);
    const rowCandidates = useMemo(() => (
        Array.isArray(row?.candidates) ? row.candidates : []
    ), [row?.candidates]);
    const rowHistoryCandidates = useMemo(() => (
        Array.isArray(row?.history_candidates)
            ? row.history_candidates
            : rowCandidates.filter((candidate) => candidate?.is_history_candidate)
    ), [row?.history_candidates, rowCandidates]);
    const rowHistoryCandidateSignature = useMemo(() => rowHistoryCandidates
        .map((candidate) => [
            candidate?.key || getWarehousePickingCandidateKey(candidate),
            candidate?.name,
            candidate?.sku,
        ].filter(Boolean).join(':'))
        .filter(Boolean)
        .join('|'), [rowHistoryCandidates]);
    const productCandidates = useMemo(() => rowCandidates.filter((candidate) => !candidate?.is_history_candidate), [rowCandidates]);
    const filteredCandidates = useMemo(() => (
        normalizedQuery
            ? productCandidates.filter((candidate, index) => buildWarehousePickingCandidateSearchText(candidate, row, index).includes(normalizedQuery))
            : productCandidates
    ), [normalizedQuery, productCandidates, row]);
    const filteredHistoryCandidates = useMemo(() => (
        normalizedQuery
            ? historyCandidates.filter((candidate, index) => buildWarehousePickingCandidateSearchText(candidate, row, index).includes(normalizedQuery))
            : historyCandidates
    ), [historyCandidates, normalizedQuery, row]);
    const shouldSearchManualProducts = open && (normalizedQuery.length >= 2 || /^\d+$/.test(normalizedQuery));
    const displayCandidates = useMemo(() => (
        activeTab === WAREHOUSE_PICKING_CANDIDATE_TAB_HISTORY
            ? filteredHistoryCandidates
            : (
                normalizedQuery
                    ? mergeWarehousePickingCandidates(filteredCandidates, manualCandidates)
                    : filteredCandidates
            )
    ), [activeTab, filteredCandidates, filteredHistoryCandidates, manualCandidates, normalizedQuery]);

    useEffect(() => {
        if (!open) {
            setQuery(selectedLabel);
            setManualCandidates([]);
            setManualLoading(false);
            setActiveTab(WAREHOUSE_PICKING_CANDIDATE_TAB_PRODUCTS);
        }
    }, [open, selectedLabel]);

    useEffect(() => {
        if (!autoOpenToken || saving || typeof window === 'undefined') return undefined;

        setQuery('');
        setOpen(true);
        const frameId = window.requestAnimationFrame(() => {
            inputRef.current?.focus?.();
        });

        return () => window.cancelAnimationFrame(frameId);
    }, [autoOpenToken, saving]);

    useEffect(() => {
        setHighlightIndex(0);
    }, [activeTab, normalizedQuery, row?.row_id]);

    useEffect(() => {
        setActiveTab(WAREHOUSE_PICKING_CANDIDATE_TAB_PRODUCTS);
        setHistoryCandidates(refreshWarehousePickingHistoryCandidates(
            mergeWarehousePickingCandidates(
                getWarehousePickingHistoryCandidates(row?.original),
                rowHistoryCandidates
            ),
            productCandidates
        ));
    }, [productCandidates, row?.original, row?.original_key, row?.row_id, rowHistoryCandidateSignature, rowHistoryCandidates]);

    useEffect(() => {
        if (!open) return undefined;

        const handleOutsideClick = (event) => {
            if (rootRef.current && !rootRef.current.contains(event.target)) {
                setOpen(false);
                setQuery(selectedLabel);
            }
        };

        document.addEventListener('mousedown', handleOutsideClick);
        return () => document.removeEventListener('mousedown', handleOutsideClick);
    }, [open, selectedLabel]);

    useEffect(() => {
        if (!shouldSearchManualProducts) {
            setManualCandidates([]);
            setManualLoading(false);
            return undefined;
        }

        let cancelled = false;
        setManualLoading(true);

        const timerId = window.setTimeout(async () => {
            try {
                const response = await productApi.getAll({
                    picker: 1,
                    replace_picker: 1,
                    allow_variants: 1,
                    per_page: 20,
                    search: query.trim(),
                });
                const products = Array.isArray(response.data?.data) ? response.data.data : [];
                const entries = products
                    .map((product) => normalizeWarehousePickingCandidate(product, { is_manual_search_result: true }))
                    .filter(Boolean);

                if (!cancelled) {
                    setManualCandidates(entries);
                    setHistoryCandidates((current) => refreshWarehousePickingHistoryCandidates(current, entries));
                }
            } catch (error) {
                console.error('Cannot search products for warehouse picking.', error);
                if (!cancelled) {
                    setManualCandidates([]);
                }
            } finally {
                if (!cancelled) {
                    setManualLoading(false);
                }
            }
        }, 220);

        return () => {
            cancelled = true;
            window.clearTimeout(timerId);
        };
    }, [query, shouldSearchManualProducts]);

    const selectCandidate = useCallback((candidate) => {
        if (!candidate?.key || saving) return;

        onSelectCandidate(row.row_id, candidate);
        setQuery(getWarehousePickingCandidateLabel(candidate));
        setOpen(false);
    }, [onSelectCandidate, row?.row_id, saving]);
    const resetToOriginal = useCallback(() => {
        if (saving || !row?.original?.key) return;

        onSelectCandidate(row.row_id, row.original);
        setQuery(getWarehousePickingCandidateLabel(row.original));
        setOpen(false);
    }, [onSelectCandidate, row?.original, row?.row_id, saving]);
    const removeHistoryCandidate = useCallback((candidate, event) => {
        event.preventDefault();
        event.stopPropagation();
        if (saving) return;

        setHistoryCandidates(removeWarehousePickingHistoryCandidate(row?.original, candidate));
    }, [row?.original, saving]);
    const handleTabChange = useCallback((tab) => {
        if (saving) return;

        setActiveTab(tab);
        setQuery('');
        setOpen(true);
        setHighlightIndex(0);
    }, [saving]);

    const handleKeyDown = (event) => {
        if (saving) return;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
            setHighlightIndex((current) => Math.min(current + 1, Math.max(displayCandidates.length - 1, 0)));
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            setHighlightIndex((current) => Math.max(current - 1, 0));
        } else if (event.key === 'Enter') {
            if (!open) return;
            event.preventDefault();
            selectCandidate(displayCandidates[highlightIndex]);
        } else if (event.key === 'Escape') {
            setOpen(false);
            setQuery(selectedLabel);
        }
    };

    return (
        <div ref={rootRef} className="relative w-full">
            <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                    <input
                        ref={inputRef}
                        type="text"
                        value={query}
                        onFocus={() => {
                            setQuery('');
                            setOpen(true);
                        }}
                        onChange={(event) => {
                            setQuery(event.target.value);
                            setOpen(true);
                        }}
                        onKeyDown={handleKeyDown}
                        disabled={saving}
                        placeholder="Gõ STT, mã SP hoặc tên SP để tìm..."
                        className="h-10 w-full rounded-sm border border-primary/15 bg-white pl-3 pr-10 text-[13px] font-semibold text-primary/75 outline-none transition-all placeholder:text-primary/25 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <button
                        type="button"
                        onClick={() => {
                            if (saving) return;
                            setOpen((current) => {
                                if (!current) {
                                    setQuery('');
                                }
                                return !current;
                            });
                        }}
                        disabled={saving}
                        className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-sm text-primary/45 transition-all hover:bg-primary/[0.04] hover:text-primary disabled:cursor-not-allowed"
                        title="Mở danh sách"
                    >
                        <span className="material-symbols-outlined text-[18px]">{open ? 'expand_less' : 'expand_more'}</span>
                    </button>
                </div>
                {!usingOriginal ? (
                    <button
                        type="button"
                        onClick={resetToOriginal}
                        disabled={saving}
                        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-sm border border-rose-200 bg-white text-rose-600 shadow-sm transition-all hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                        title="Về mã gốc dòng này"
                        aria-label="Về mã gốc dòng này"
                    >
                        <span className="material-symbols-outlined text-[18px]">undo</span>
                    </button>
                ) : null}
            </div>
            {open ? (
                <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-sm border border-primary/15 bg-white shadow-2xl">
                    <div className="grid grid-cols-2 gap-1 border-b border-primary/10 bg-primary/[0.03] p-1">
                        <button
                            type="button"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => handleTabChange(WAREHOUSE_PICKING_CANDIDATE_TAB_PRODUCTS)}
                            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-sm px-2 text-[11px] font-black transition-all ${
                                activeTab === WAREHOUSE_PICKING_CANDIDATE_TAB_PRODUCTS
                                    ? 'bg-white text-primary shadow-sm'
                                    : 'text-primary/40 hover:bg-white/70 hover:text-primary/65'
                            }`}
                        >
                            <span className="material-symbols-outlined text-[14px]">inventory_2</span>
                            Sản phẩm
                        </button>
                        <button
                            type="button"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => handleTabChange(WAREHOUSE_PICKING_CANDIDATE_TAB_HISTORY)}
                            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-sm px-2 text-[11px] font-black transition-all ${
                                activeTab === WAREHOUSE_PICKING_CANDIDATE_TAB_HISTORY
                                    ? 'bg-white text-emerald-700 shadow-sm'
                                    : 'text-primary/40 hover:bg-white/70 hover:text-primary/65'
                            }`}
                        >
                            <span className="material-symbols-outlined text-[14px]">history</span>
                            Lịch sử
                            {historyCandidates.length > 0 ? (
                                <span className="rounded-full bg-emerald-50 px-1.5 text-[10px] text-emerald-700">{historyCandidates.length}</span>
                            ) : null}
                        </button>
                    </div>
                    <div className="max-h-56 overflow-y-auto py-1">
                    {displayCandidates.length > 0 ? displayCandidates.map((candidate, index) => (
                        <div
                            key={candidate.key}
                            onMouseEnter={() => setHighlightIndex(index)}
                            className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-all ${
                                index === highlightIndex
                                    ? 'bg-emerald-50 text-primary'
                                    : 'text-primary/75 hover:bg-primary/[0.04]'
                            }`}
                        >
                            <button
                                type="button"
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                    selectCandidate(candidate);
                                }}
                                className="min-w-0 flex-1 text-left"
                            >
                                <span className="block truncate font-bold">{candidate.name}</span>
                            </button>
                            {candidate.sku ? (
                                <span className="shrink-0 text-[11px] font-black text-primary/35">{candidate.sku}</span>
                            ) : null}
                            {activeTab === WAREHOUSE_PICKING_CANDIDATE_TAB_HISTORY ? (
                                <button
                                    type="button"
                                    onMouseDown={(event) => removeHistoryCandidate(candidate, event)}
                                    disabled={saving}
                                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-primary/10 bg-white text-primary/30 transition-all hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
                                    title="Xóa khỏi lịch sử sản phẩm này"
                                    aria-label="Xóa khỏi lịch sử sản phẩm này"
                                >
                                    <span className="material-symbols-outlined text-[14px]">close</span>
                                </button>
                            ) : null}
                        </div>
                    )) : manualLoading ? (
                        <div className="flex items-center gap-2 px-3 py-3 text-[12px] font-bold text-primary/40">
                            <span className="material-symbols-outlined animate-refresh-spin text-[16px]">progress_activity</span>
                            Đang tìm trong kho sản phẩm...
                        </div>
                    ) : (
                        <div className="px-3 py-3 text-[12px] font-bold text-primary/35">
                            {activeTab === WAREHOUSE_PICKING_CANDIDATE_TAB_HISTORY
                                ? 'Chưa có lịch sử cho sản phẩm này.'
                                : 'Không thấy sản phẩm khớp từ khóa.'}
                        </div>
                    )}
                    </div>
                </div>
            ) : null}
        </div>
    );
};

const WarehousePickingReplacementModal = ({
    open,
    orders = [],
    rows = [],
    attributes = [],
    loading,
    saving,
    searchTerm,
    onSearchTermChange,
    onSelectCandidate,
    onClose,
    onSubmit,
    onSubmitCategoryGroup,
    categoryGroupUndoRows = [],
    onRestoreCategoryGroupRow,
    onRestoreAllCategoryGroupRows,
}) => {
    const [activeTab, setActiveTab] = useState(WAREHOUSE_PICKING_REPLACEMENT_TAB_LINE);
    const isCategoryGroupTab = activeTab === WAREHOUSE_PICKING_REPLACEMENT_TAB_CATEGORY_GROUP;
    const normalizedSearch = normalizeWarehouseReplacementText(searchTerm);
    const visibleRows = useMemo(() => (
        normalizedSearch
            ? rows.filter((row) => buildWarehousePickingRowSearchText(row).includes(normalizedSearch))
            : rows
    ), [normalizedSearch, rows]);
    const changedCount = useMemo(
        () => rows.filter((row) => !isWarehousePickingRowUsingOriginal(row)).length,
        [rows]
    );
    const normalizedCategoryGroupUndoRows = Array.isArray(categoryGroupUndoRows) ? categoryGroupUndoRows : [];
    const hasCategoryGroupUndoRows = normalizedCategoryGroupUndoRows.length > 0;
    const [categoryGroupCategories, setCategoryGroupCategories] = useState([]);
    const [categoryGroupCategoriesLoading, setCategoryGroupCategoriesLoading] = useState(false);
    const [categoryGroupSourceId, setCategoryGroupSourceId] = useState('');
    const [categoryGroupTargetId, setCategoryGroupTargetId] = useState('');
    const [categoryGroupPreviewRows, setCategoryGroupPreviewRows] = useState([]);
    const [categoryGroupPreviewing, setCategoryGroupPreviewing] = useState(false);
    const [categoryGroupLoading, setCategoryGroupLoading] = useState(false);
    const [categoryGroupError, setCategoryGroupError] = useState('');
    const categoryGroupPreviewAbortRef = useRef(null);
    const [editingRowIds, setEditingRowIds] = useState(new Set());
    const [rowPickerOpenTokens, setRowPickerOpenTokens] = useState({});
    const orderCount = useMemo(
        () => new Set(rows.map((row) => row.order_id).filter(Boolean)).size,
        [rows]
    );
    const orderInfoLines = useMemo(() => (
        (Array.isArray(orders) ? orders : [])
            .map((order) => {
                const orderNumber = String(order?.order_number || (order?.id ? `Đơn #${order.id}` : '')).trim();
                const customerName = String(order?.customer_name || '').trim();
                const customerPhone = String(order?.customer_phone || '').trim();
                const address = String(order?.shipping_address || '').trim();
                const text = [orderNumber, customerName, customerPhone, address].filter(Boolean).join(' - ');

                return text ? { key: order?.id || orderNumber || text, text } : null;
            })
            .filter(Boolean)
    ), [orders]);
    const rowCategorySignature = useMemo(() => (
        (Array.isArray(rows) ? rows : [])
            .map((row) => [
                row?.row_id,
                row?.original_key,
                getWarehousePickingGroupCategoryId(row?.original),
                row?.original?.name,
                row?.original?.sku,
            ].filter(Boolean).join(':'))
            .join('|')
    ), [rows]);
    const categoryGroupOptions = useMemo(
        () => flattenWarehousePickingCategoryOptions(categoryGroupCategories),
        [categoryGroupCategories]
    );
    const categoryGroupById = useMemo(() => {
        const map = new Map();
        categoryGroupOptions.forEach((category) => {
            map.set(String(category.id), category);
        });
        return map;
    }, [categoryGroupOptions]);
    const categoryGroupSource = categoryGroupById.get(String(categoryGroupSourceId)) || null;
    const categoryGroupTarget = categoryGroupById.get(String(categoryGroupTargetId)) || null;
    const categoryGroupAttributeById = useMemo(() => {
        const map = {};
        (Array.isArray(attributes) ? attributes : []).forEach((attribute) => {
            if (attribute?.id != null) map[String(attribute.id)] = attribute;
        });
        return map;
    }, [attributes]);
    const categoryGroupSourceRows = useMemo(() => (
        (Array.isArray(rows) ? rows : []).filter((row) => (
            categoryGroupSourceId
                ? getWarehousePickingGroupCategoryId(row?.original) === String(categoryGroupSourceId)
                : false
        ))
    ), [categoryGroupSourceId, rows]);
    const categoryGroupMatchedCount = categoryGroupPreviewRows.filter((row) => row.replacementCandidate).length;
    const categoryGroupReviewCount = categoryGroupPreviewRows.filter((row) => row.status === 'review').length;
    const categoryGroupMissingCount = categoryGroupPreviewRows.filter((row) => row.status === 'missing').length;
    const canRunCategoryGroupPreview = !loading
        && !saving
        && !categoryGroupLoading
        && categoryGroupSourceRows.length > 0
        && categoryGroupSourceId
        && categoryGroupTargetId
        && categoryGroupSourceId !== categoryGroupTargetId;
    const canSubmitCategoryGroup = !loading
        && !saving
        && !categoryGroupLoading
        && categoryGroupMatchedCount > 0;
    const canSaveReplacements = !loading
        && !saving
        && rows.length > 0;

    const resetCategoryGroupPreview = useCallback(() => {
        categoryGroupPreviewAbortRef.current?.abort();
        categoryGroupPreviewAbortRef.current = null;
        setCategoryGroupPreviewRows([]);
        setCategoryGroupPreviewing(false);
        setCategoryGroupLoading(false);
        setCategoryGroupError('');
    }, []);

    const renderCategoryGroupOptionLabel = useCallback((category) => (
        `${'--'.repeat(Number(category?.depth) || 0)} ${category?.name || 'Danh mục'}`.trim()
    ), []);
    const openRowPicker = useCallback((rowId) => {
        if (saving) return;

        setEditingRowIds((current) => {
            const next = new Set(current);
            next.add(rowId);
            return next;
        });
        setRowPickerOpenTokens((current) => ({
            ...current,
            [rowId]: (Number(current[rowId]) || 0) + 1,
        }));
    }, [saving]);
    const handleSelectCandidate = useCallback((rowId, candidate) => {
        const row = rows.find((item) => item.row_id === rowId);
        const selectedIsOriginal = row
            ? isWarehousePickingCandidateOriginalForRow(row, candidate)
            : false;

        setEditingRowIds((current) => {
            const next = new Set(current);
            if (selectedIsOriginal) {
                next.delete(rowId);
            } else {
                next.add(rowId);
            }
            return next;
        });

        onSelectCandidate(rowId, candidate);
    }, [onSelectCandidate, rows]);

    useEffect(() => {
        if (!open || !isCategoryGroupTab || categoryGroupCategories.length > 0) {
            return undefined;
        }

        let disposed = false;
        setCategoryGroupCategoriesLoading(true);

        categoryApi.getAll()
            .then((response) => {
                if (disposed) return;
                setCategoryGroupCategories(resolveWarehousePickingCategoryRows(response.data));
            })
            .catch((error) => {
                if (disposed) return;
                console.error('Cannot load warehouse picking categories.', error);
                setCategoryGroupCategories([]);
                setCategoryGroupError('Không tải được danh mục sản phẩm.');
            })
            .finally(() => {
                if (!disposed) setCategoryGroupCategoriesLoading(false);
            });

        return () => {
            disposed = true;
        };
    }, [categoryGroupCategories.length, isCategoryGroupTab, open]);

    useEffect(() => {
        if (!open) return;

        setCategoryGroupSourceId(getWarehousePickingCategoryGroupMostCommonCategoryId(rows));
        setCategoryGroupTargetId('');
        resetCategoryGroupPreview();
    }, [open, resetCategoryGroupPreview, rowCategorySignature, rows]);

    useEffect(() => () => {
        categoryGroupPreviewAbortRef.current?.abort();
    }, []);

    const handleRunCategoryGroupPreview = useCallback(async () => {
        if (!canRunCategoryGroupPreview) return;

        categoryGroupPreviewAbortRef.current?.abort();
        const controller = new AbortController();
        categoryGroupPreviewAbortRef.current = controller;

        setCategoryGroupLoading(true);
        setCategoryGroupPreviewing(true);
        setCategoryGroupError('');

        try {
            const targetProducts = await fetchWarehousePickingCategoryGroupProducts(categoryGroupTargetId, controller.signal);
            const categoryWords = buildWarehousePickingCategoryWordSet(categoryGroupSource, categoryGroupTarget);
            const context = {
                attributeById: categoryGroupAttributeById,
                categoryWords,
            };
            const nextRows = categoryGroupSourceRows.map((row) => {
                const result = findWarehousePickingCategoryGroupReplacement(row.original, targetProducts, context);
                return {
                    rowId: row.row_id,
                    lineNumber: row.line_number,
                    orderNumber: row.order_number,
                    row,
                    sourceCandidate: row.original,
                    replacementCandidate: result.product,
                    status: result.status,
                    statusLabel: result.statusLabel,
                    confidence: result.confidence,
                    reasons: result.reasons,
                    score: result.score,
                    competingCandidate: result.competingProduct,
                };
            });

            setCategoryGroupPreviewRows(nextRows);
        } catch (error) {
            if (error?.code !== 'ERR_CANCELED' && error?.name !== 'CanceledError' && error?.name !== 'AbortError') {
                console.error('Cannot preview warehouse picking category group replacement.', error);
                setCategoryGroupError('Không tải được sản phẩm trong danh mục đích.');
            }
        } finally {
            if (categoryGroupPreviewAbortRef.current === controller) {
                categoryGroupPreviewAbortRef.current = null;
            }
            setCategoryGroupLoading(false);
        }
    }, [
        canRunCategoryGroupPreview,
        categoryGroupAttributeById,
        categoryGroupSource,
        categoryGroupSourceRows,
        categoryGroupTarget,
        categoryGroupTargetId,
    ]);

    const handleSubmitCategoryGroup = useCallback(() => {
        const rowsToApply = categoryGroupPreviewRows.filter((row) => row.replacementCandidate);
        if (rowsToApply.length === 0) return;

        onSubmitCategoryGroup?.(rowsToApply);
    }, [categoryGroupPreviewRows, onSubmitCategoryGroup]);

    useEffect(() => {
        if (!open) {
            setActiveTab(WAREHOUSE_PICKING_REPLACEMENT_TAB_LINE);
            setEditingRowIds(new Set());
            setRowPickerOpenTokens({});
            setCategoryGroupSourceId('');
            setCategoryGroupTargetId('');
            setCategoryGroupPreviewRows([]);
            setCategoryGroupPreviewing(false);
            setCategoryGroupLoading(false);
            setCategoryGroupError('');
        }
    }, [open]);

    useEffect(() => {
        const validRowIds = new Set(rows.map((row) => row.row_id));

        setEditingRowIds((current) => {
            const next = new Set(Array.from(current).filter((rowId) => validRowIds.has(rowId)));
            return next.size === current.size ? current : next;
        });
        setRowPickerOpenTokens((current) => Object.fromEntries(
            Object.entries(current).filter(([rowId]) => validRowIds.has(rowId))
        ));
    }, [rows]);

    if (!open || typeof document === 'undefined') return null;

    return createPortal(
        <div className="fixed inset-0 z-[100000] flex items-end justify-center bg-slate-950/35 px-2 py-0 backdrop-blur-[2px] sm:items-center sm:px-4 sm:py-6">
            <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-t-[20px] border border-primary/10 bg-white shadow-2xl sm:max-h-[92vh] sm:rounded-sm">
                <div className="flex items-start justify-between gap-3 border-b border-primary/10 bg-primary/[0.03] px-4 py-4 sm:gap-4 sm:px-5">
                    <div className="min-w-0">
                        <div className="text-[10px] font-black uppercase tracking-[0.18em] text-primary/45">Kho nhặt hàng</div>
                        <h2 className="mt-1 text-[18px] font-black text-primary">
                            {isCategoryGroupTab ? 'Đổi nhóm khi nhặt hàng' : 'Đổi khi nhặt hàng'}
                        </h2>
                        <div className="mt-1 text-[12px] font-bold text-primary/50">
                            {loading ? 'Đang tải sản phẩm trong đơn...' : `${formatNumber(orderCount)} đơn, ${formatNumber(rows.length)} dòng sản phẩm`}
                        </div>
                        {orderInfoLines.length > 0 ? (
                            <div className="mt-2 max-h-12 space-y-1 overflow-y-auto pr-2 text-[11px] font-semibold leading-snug text-primary/35 sm:max-h-14 sm:text-[12px]">
                                {orderInfoLines.map((item) => (
                                    <div key={item.key} className="truncate" title={item.text}>
                                        {item.text}
                                    </div>
                                ))}
                            </div>
                        ) : null}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-primary/10 bg-white text-primary/45 transition-all hover:border-primary/25 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                        title="Đóng"
                    >
                        <span className="material-symbols-outlined text-[18px]">close</span>
                    </button>
                </div>

                <div className="hidden border-b border-primary/10 bg-white px-5 pt-3 sm:block">
                    <div className="grid grid-cols-2 gap-1 rounded-sm border border-primary/10 bg-primary/[0.03] p-1">
                        <button
                            type="button"
                            onClick={() => setActiveTab(WAREHOUSE_PICKING_REPLACEMENT_TAB_LINE)}
                            disabled={saving}
                            className={`inline-flex h-10 items-center justify-center gap-2 rounded-sm px-3 text-[12px] font-black uppercase tracking-[0.08em] transition-all ${
                                !isCategoryGroupTab
                                    ? 'bg-primary text-white shadow-sm'
                                    : 'text-primary/45 hover:bg-white hover:text-primary'
                            }`}
                        >
                            <span className="material-symbols-outlined text-[17px]">view_list</span>
                            Đổi từng dòng
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab(WAREHOUSE_PICKING_REPLACEMENT_TAB_CATEGORY_GROUP)}
                            disabled={saving}
                            className={`inline-flex h-10 items-center justify-center gap-2 rounded-sm px-3 text-[12px] font-black uppercase tracking-[0.08em] transition-all ${
                                isCategoryGroupTab
                                    ? 'bg-emerald-600 text-white shadow-sm'
                                    : 'text-primary/45 hover:bg-emerald-50 hover:text-emerald-700'
                            }`}
                        >
                            <span className="material-symbols-outlined text-[17px]">category</span>
                            Đổi nhóm theo danh mục
                        </button>
                    </div>
                </div>

                <div className="flex flex-col gap-2 border-b border-primary/10 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 sm:px-5">
                    {isCategoryGroupTab ? (
                        <>
                            <div className="grid min-w-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                                <label className="min-w-0">
                                    <span className="mb-1 block text-[11px] font-black uppercase tracking-[0.12em] text-primary/45">Danh mục nguồn</span>
                                    <select
                                        value={categoryGroupSourceId}
                                        onChange={(event) => {
                                            setCategoryGroupSourceId(event.target.value);
                                            resetCategoryGroupPreview();
                                        }}
                                        disabled={categoryGroupCategoriesLoading || saving}
                                        className="h-10 w-full rounded-sm border border-primary/15 bg-white px-3 text-[13px] font-semibold text-primary outline-none transition-all focus:border-primary/40 focus:ring-2 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        <option value="">{categoryGroupCategoriesLoading ? 'Đang tải danh mục...' : '-- Chọn danh mục nguồn --'}</option>
                                        {categoryGroupOptions.map((category) => (
                                            <option key={`warehouse-source-${category.id}`} value={category.id}>
                                                {renderCategoryGroupOptionLabel(category)}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="min-w-0">
                                    <span className="mb-1 block text-[11px] font-black uppercase tracking-[0.12em] text-primary/45">Danh mục đích</span>
                                    <select
                                        value={categoryGroupTargetId}
                                        onChange={(event) => {
                                            setCategoryGroupTargetId(event.target.value);
                                            resetCategoryGroupPreview();
                                        }}
                                        disabled={categoryGroupCategoriesLoading || saving}
                                        className="h-10 w-full rounded-sm border border-primary/15 bg-white px-3 text-[13px] font-semibold text-primary outline-none transition-all focus:border-primary/40 focus:ring-2 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        <option value="">{categoryGroupCategoriesLoading ? 'Đang tải danh mục...' : '-- Chọn danh mục đích --'}</option>
                                        {categoryGroupOptions.map((category) => (
                                            <option key={`warehouse-target-${category.id}`} value={category.id}>
                                                {renderCategoryGroupOptionLabel(category)}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <button
                                    type="button"
                                    onClick={handleRunCategoryGroupPreview}
                                    disabled={!canRunCategoryGroupPreview}
                                    className="inline-flex h-10 items-center justify-center gap-2 self-end rounded-sm bg-primary px-4 text-[12px] font-black uppercase tracking-[0.08em] text-white transition-all hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                    <span className={`material-symbols-outlined text-[17px] ${categoryGroupLoading ? 'animate-refresh-spin' : ''}`}>
                                        {categoryGroupLoading ? 'progress_activity' : 'find_replace'}
                                    </span>
                                    {categoryGroupPreviewing ? 'Tìm lại' : 'Tìm tương ứng'}
                                </button>
                            </div>
                            <div className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-sm border border-sky-200 bg-sky-50 px-3 text-[12px] font-black text-sky-700 sm:justify-start">
                                <span className="material-symbols-outlined text-[17px]">filter_alt</span>
                                {formatNumber(categoryGroupSourceRows.length)} dòng nguồn
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="relative min-w-0 flex-1 sm:min-w-[260px]">
                                <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-primary/30">search</span>
                                <input
                                    value={searchTerm}
                                    onChange={(event) => onSearchTermChange(event.target.value)}
                                    placeholder="Tìm theo STT, mã SP hoặc tên sản phẩm..."
                                    className="h-10 w-full rounded-sm border border-primary/15 bg-white pl-10 pr-3 text-[13px] font-semibold text-primary outline-none transition-all placeholder:text-primary/25 focus:border-primary/40 focus:ring-2 focus:ring-primary/10"
                                    autoFocus
                                />
                            </div>
                            <div className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-sm border border-emerald-200 bg-emerald-50 px-3 text-[12px] font-black text-emerald-700 sm:justify-start">
                                <span className="material-symbols-outlined text-[17px]">swap_horiz</span>
                                {formatNumber(changedCount)} dòng lấy khác mã gốc
                            </div>
                        </>
                    )}
                </div>

                <div className="min-h-[360px] flex-1 overflow-auto bg-[#f8fafc]">
                    {isCategoryGroupTab ? (
                        <div className="p-4">
                            {categoryGroupError ? (
                                <div className="mb-3 rounded-sm border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-bold text-rose-700">
                                    {categoryGroupError}
                                </div>
                            ) : null}
                            {hasCategoryGroupUndoRows ? (
                                <div className="mb-3 rounded-sm border border-amber-200 bg-amber-50/85 px-4 py-3 shadow-sm">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 text-[12px] font-black uppercase tracking-[0.12em] text-amber-800">
                                                <span className="material-symbols-outlined text-[17px]">history</span>
                                                Vừa áp dụng đổi nhóm {formatNumber(normalizedCategoryGroupUndoRows.length)} dòng
                                            </div>
                                            <div className="mt-1 text-[12px] font-semibold text-amber-800/70">
                                                Kiểm tra lại trước khi bấm Áp dụng vào đơn.
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={onRestoreAllCategoryGroupRows}
                                            disabled={saving}
                                            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-sm border border-amber-300 bg-white px-3 text-[12px] font-black text-amber-800 transition-all hover:border-amber-400 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                                        >
                                            <span className="material-symbols-outlined text-[16px]">restart_alt</span>
                                            Hoàn tác tất cả
                                        </button>
                                    </div>
                                    <div className="mt-3 grid max-h-28 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                                        {normalizedCategoryGroupUndoRows.map((entry) => (
                                            <button
                                                key={`${entry.batchId || 'warehouse-group-undo'}-${entry.rowId}`}
                                                type="button"
                                                onClick={() => onRestoreCategoryGroupRow?.(entry.rowId)}
                                                disabled={saving}
                                                className="flex min-h-9 min-w-0 items-center gap-2 rounded-sm border border-amber-200 bg-white/85 px-2.5 py-1.5 text-left text-[12px] font-bold text-primary transition-all hover:border-amber-300 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                                            >
                                                <span className="material-symbols-outlined shrink-0 text-[15px] text-amber-700">undo</span>
                                                <span className="shrink-0 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-black text-sky-700">
                                                    STT {entry.lineNumber || '?'}
                                                </span>
                                                <span className="min-w-0 flex-1 truncate">
                                                    {entry.toName || 'Hàng mới'}{' -> '}{entry.fromName || 'Hàng cũ'}
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                            {categoryGroupPreviewing ? (
                                <div className="overflow-hidden rounded-sm border border-primary/10 bg-white">
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-primary/10 bg-primary/[0.03] px-4 py-3">
                                        <div className="text-[13px] font-black text-primary">Kết quả đổi nhóm theo danh mục</div>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-black text-emerald-700">
                                                {formatNumber(categoryGroupMatchedCount)}/{formatNumber(categoryGroupPreviewRows.length)} đổi được
                                            </span>
                                            {categoryGroupReviewCount > 0 ? (
                                                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-700">
                                                    {formatNumber(categoryGroupReviewCount)} cần kiểm tra
                                                </span>
                                            ) : null}
                                            {categoryGroupMissingCount > 0 ? (
                                                <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-black text-rose-700">
                                                    {formatNumber(categoryGroupMissingCount)} chưa thấy
                                                </span>
                                            ) : null}
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-[minmax(0,1fr)_36px_minmax(0,1fr)_150px] gap-3 border-b border-primary/10 bg-[#eef3f8] px-4 py-3 text-[11px] font-black uppercase tracking-[0.12em] text-primary/55">
                                        <div>Sản phẩm gốc</div>
                                        <div />
                                        <div>Hàng thực nhặt</div>
                                        <div>Trạng thái</div>
                                    </div>
                                    <div className="max-h-[52vh] overflow-y-auto">
                                        {categoryGroupLoading && categoryGroupPreviewRows.length === 0 ? (
                                            <div className="flex h-[260px] items-center justify-center">
                                                <div className="flex items-center gap-3 rounded-sm border border-primary/10 bg-white px-4 py-3 text-[13px] font-bold text-primary/60 shadow-sm">
                                                    <span className="material-symbols-outlined animate-refresh-spin text-[18px]">progress_activity</span>
                                                    Đang đối chiếu sản phẩm trong danh mục đích...
                                                </div>
                                            </div>
                                        ) : categoryGroupPreviewRows.length > 0 ? (
                                            categoryGroupPreviewRows.map((previewRow) => {
                                                const replacement = previewRow.replacementCandidate;
                                                const statusClass = previewRow.status === 'matched'
                                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                    : previewRow.status === 'review'
                                                        ? 'border-amber-200 bg-amber-50 text-amber-700'
                                                        : 'border-rose-200 bg-rose-50 text-rose-700';
                                                const stockValue = resolveWarehouseReplacementNumber(
                                                    replacement?.available_to_sell,
                                                    replacement?.stock_quantity
                                                );

                                                return (
                                                    <div
                                                        key={previewRow.rowId}
                                                        className="grid min-h-[82px] grid-cols-[minmax(0,1fr)_36px_minmax(0,1fr)_150px] items-center gap-3 border-b border-primary/5 bg-white px-4 py-3 last:border-b-0"
                                                    >
                                                        <div className="min-w-0">
                                                            <div className="flex flex-wrap items-center gap-1.5">
                                                                <span className="rounded-sm border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-black text-sky-700">
                                                                    STT {previewRow.lineNumber}
                                                                </span>
                                                                <span className="rounded-sm border border-orange-200 bg-orange-50 px-2 py-0.5 text-[11px] font-black text-orange-700">
                                                                    {formatOrderItemQuantity(previewRow.row?.quantity)}x
                                                                </span>
                                                            </div>
                                                            <div className="mt-2 truncate text-[14px] font-black text-primary" title={previewRow.sourceCandidate?.name}>
                                                                {previewRow.sourceCandidate?.name}
                                                            </div>
                                                            {previewRow.sourceCandidate?.sku ? (
                                                                <div className="mt-1 truncate text-[12px] font-black text-primary/35">
                                                                    {previewRow.sourceCandidate.sku}
                                                                </div>
                                                            ) : null}
                                                        </div>
                                                        <div className="flex justify-center">
                                                            <span className={`material-symbols-outlined text-[18px] ${replacement ? 'text-emerald-600' : 'text-rose-500'}`}>
                                                                {replacement ? 'arrow_forward' : 'error'}
                                                            </span>
                                                        </div>
                                                        <div className="min-w-0">
                                                            {replacement ? (
                                                                <>
                                                                    <div className="truncate text-[14px] font-black text-emerald-800" title={replacement.name}>
                                                                        {replacement.name}
                                                                    </div>
                                                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                                                        {replacement.sku ? (
                                                                            <span className="max-w-[180px] truncate rounded-full border border-primary/10 bg-white px-2 py-0.5 text-[10px] font-black text-primary/45">
                                                                                {replacement.sku}
                                                                            </span>
                                                                        ) : null}
                                                                        {stockValue !== null ? (
                                                                            <span className="rounded-full border border-primary/10 bg-white px-2 py-0.5 text-[10px] font-black text-emerald-700">
                                                                                Còn {formatOrderItemQuantity(stockValue)}
                                                                            </span>
                                                                        ) : null}
                                                                        {(previewRow.reasons || []).map((reason) => (
                                                                            <span key={reason} className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-black text-sky-700">
                                                                                {reason}
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                </>
                                                            ) : (
                                                                <div className="text-[13px] font-bold text-primary/35">
                                                                    Chưa map được sản phẩm tương ứng
                                                                </div>
                                                            )}
                                                        </div>
                                                        <div>
                                                            <span className={`inline-flex rounded-full border px-2 py-1 text-[11px] font-black ${statusClass}`}>
                                                                {previewRow.statusLabel}
                                                            </span>
                                                        </div>
                                                    </div>
                                                );
                                            })
                                        ) : (
                                            <div className="px-4 py-10 text-center text-[13px] font-bold text-primary/40">
                                                Chưa có dòng nào thuộc danh mục nguồn đã chọn.
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div className="flex h-[420px] items-center justify-center text-center">
                                    <div className="rounded-sm border border-dashed border-primary/15 bg-white px-5 py-6 text-[13px] font-bold text-primary/45">
                                        Chọn danh mục nguồn và danh mục đích rồi bấm tìm để xem preview.
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : loading ? (
                        <div className="flex h-[420px] items-center justify-center">
                            <div className="flex items-center gap-3 rounded-sm border border-primary/10 bg-white px-4 py-3 text-[13px] font-bold text-primary/60 shadow-sm">
                                <span className="material-symbols-outlined animate-refresh-spin text-[18px]">progress_activity</span>
                                Đang tải bảng đổi khi nhặt hàng...
                            </div>
                        </div>
                    ) : visibleRows.length > 0 ? (
                        <>
                        <div className="space-y-3 p-3 sm:hidden">
                            {visibleRows.map((row) => {
                                const rowChanged = !isWarehousePickingRowUsingOriginal(row);
                                const showActualPicker = rowChanged || editingRowIds.has(row.row_id);

                                return (
                                <div key={row.row_id} className="rounded-[16px] border border-primary/10 bg-white p-3 shadow-sm">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="rounded-sm border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-black text-sky-700">STT {row.line_number}</span>
                                                <span className="rounded-sm border border-orange-200 bg-orange-50 px-2 py-0.5 text-[11px] font-black text-orange-700">{formatOrderItemQuantity(row.quantity)}x</span>
                                            </div>
                                            <div className="mt-2 flex items-start gap-2">
                                                <div className="min-w-0 flex-1 text-[14px] font-black leading-snug text-primary" title={row.original?.name}>
                                                    {row.original?.name}
                                                </div>
                                                {!showActualPicker ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => openRowPicker(row.row_id)}
                                                        disabled={saving}
                                                        className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-sm border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-black text-emerald-700 transition-all hover:border-emerald-300 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                                                        title="Đổi hàng thực nhặt"
                                                    >
                                                        <span className="material-symbols-outlined text-[14px]">swap_horiz</span>
                                                        Đổi
                                                    </button>
                                                ) : null}
                                            </div>
                                            {row.original?.sku ? (
                                                <div className="mt-1 truncate text-[12px] font-black text-primary/35" title={row.original.sku}>{row.original.sku}</div>
                                            ) : null}
                                        </div>
                                    </div>
                                    {showActualPicker ? (
                                    <div className="mt-3 border-t border-primary/10 pt-3">
                                        <div className="mb-2 text-[10px] font-black uppercase tracking-[0.14em] text-primary/45">Hàng thực nhặt</div>
                                        <WarehousePickingCandidateCombobox
                                            row={row}
                                            saving={saving}
                                            onSelectCandidate={handleSelectCandidate}
                                            autoOpenToken={rowPickerOpenTokens[row.row_id] || 0}
                                        />
                                    </div>
                                    ) : null}
                                </div>
                                );
                            })}
                        </div>
                        <div className="hidden min-w-[900px] sm:block">
                            <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] border-b border-primary/10 bg-[#eef3f8] text-[11px] font-black uppercase tracking-[0.14em] text-primary/55">
                                <div className="border-r border-primary/10 px-5 py-3">Sản phẩm gốc</div>
                                <div className="px-5 py-3">Sản phẩm đổi / hàng thực nhặt</div>
                            </div>
                            <div className="divide-y divide-primary/10">
                                {visibleRows.map((row) => {
                                    return (
                                        <div key={row.row_id} className="grid min-h-[92px] grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-center bg-white">
                                            <div className="flex min-w-0 flex-col justify-center border-r border-primary/10 px-5 py-4">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="rounded-sm border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-black text-sky-700">STT {row.line_number}</span>
                                                    <span className="rounded-sm border border-orange-200 bg-orange-50 px-2 py-0.5 text-[11px] font-black text-orange-700">{formatOrderItemQuantity(row.quantity)}x</span>
                                                </div>
                                                <div className="mt-2 truncate text-[14px] font-black text-primary" title={row.original?.name}>{row.original?.name}</div>
                                                {row.original?.sku ? (
                                                    <div className="mt-1 truncate text-[12px] font-black text-primary/35" title={row.original.sku}>{row.original.sku}</div>
                                                ) : null}
                                            </div>
                                            <div className="flex min-w-0 items-center px-5 py-4">
                                                <WarehousePickingCandidateCombobox
                                                    row={row}
                                                    saving={saving}
                                                    onSelectCandidate={onSelectCandidate}
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                        </>
                    ) : (
                        <div className="flex h-[420px] items-center justify-center text-center">
                            <div className="rounded-sm border border-dashed border-primary/15 bg-white px-5 py-6 text-[13px] font-bold text-primary/45">
                                {rows.length > 0 ? 'Không có dòng nào khớp từ khóa.' : 'Đơn đang chọn chưa có sản phẩm để đổi khi nhặt hàng.'}
                            </div>
                        </div>
                    )}
                </div>

                <div className="flex flex-col gap-3 border-t border-primary/10 bg-white px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5 sm:py-4">
                    <div className="text-[12px] font-bold text-primary/45">
                        {isCategoryGroupTab
                            ? 'Chỉ đổi hàng thực nhặt theo danh mục, giữ nguyên hàng khách chốt và giá đơn.'
                            : 'Bên trái là hàng khách chốt, bên phải là hàng kho sẽ lấy thực tế.'}
                    </div>
                    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={saving}
                            className="h-10 flex-1 rounded-sm border border-primary/15 bg-white px-4 text-[13px] font-bold text-primary/55 transition-all hover:border-primary/25 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
                        >
                            Hủy
                        </button>
                        {isCategoryGroupTab ? (
                            <button
                                type="button"
                                onClick={handleSubmitCategoryGroup}
                                disabled={!canSubmitCategoryGroup}
                                className={`inline-flex h-10 flex-[1.4] items-center justify-center gap-2 rounded-sm px-5 text-[13px] font-black text-white transition-all sm:flex-none ${
                                    !canSubmitCategoryGroup
                                        ? 'cursor-not-allowed bg-primary/25'
                                        : 'bg-primary hover:bg-primary/90 shadow-sm'
                                }`}
                            >
                                <span className="material-symbols-outlined text-[18px]">published_with_changes</span>
                                {`Áp dụng nhóm${categoryGroupMatchedCount > 0 ? ` (${formatNumber(categoryGroupMatchedCount)})` : ''}`}
                            </button>
                        ) : null}
                        <button
                            type="button"
                            onClick={onSubmit}
                            disabled={!canSaveReplacements}
                            className={`inline-flex h-10 flex-[1.8] items-center justify-center gap-2 rounded-sm px-5 text-[13px] font-black text-white transition-all sm:flex-none ${
                                !canSaveReplacements
                                    ? 'cursor-not-allowed bg-emerald-300'
                                    : 'bg-emerald-600 hover:bg-emerald-700 shadow-sm'
                            }`}
                        >
                            <span className={`material-symbols-outlined text-[18px] ${saving ? 'animate-refresh-spin' : ''}`}>
                                {saving ? 'progress_activity' : 'save'}
                            </span>
                            {saving
                                ? 'Đang lưu...'
                                : 'Áp dụng vào đơn'}
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};

const WarehousePickingReplacementDeclarationPrompt = ({
    open,
    source,
    candidate,
    pairs = [],
    submitting,
    onConfirm,
    onDismiss,
}) => {
    if (!open || typeof document === 'undefined') return null;

    const promptPairs = (Array.isArray(pairs) && pairs.length > 0
        ? pairs
        : [{ source, candidate }]
    ).filter((pair) => pair?.source && pair?.candidate);
    const pairCount = promptPairs.length;
    const firstPair = promptPairs[0] || { source, candidate };
    const sourceLabel = getWarehousePickingCandidateLabel(firstPair.source || source);
    const candidateLabel = getWarehousePickingCandidateLabel(firstPair.candidate || candidate);

    return createPortal(
        <div className="fixed inset-0 z-[100020] flex items-end justify-center bg-slate-950/35 px-3 py-3 backdrop-blur-[1px] sm:items-center sm:p-4">
            <div className="w-full max-w-lg overflow-hidden rounded-t-[18px] border border-primary/10 bg-white shadow-2xl sm:rounded-sm">
                <div className="flex items-start gap-3 border-b border-primary/10 bg-emerald-50 px-4 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm border border-emerald-200 bg-white text-emerald-700">
                        <span className="material-symbols-outlined text-[21px]">playlist_add</span>
                    </div>
                    <div className="min-w-0">
                        <div className="text-[10px] font-black uppercase tracking-[0.16em] text-emerald-700/60">Mã thay thế</div>
                        <h3 className="mt-1 text-[16px] font-black text-primary">
                            {pairCount > 1 ? `Thêm ${formatNumber(pairCount)} mã vừa đổi nhóm?` : 'Thêm mã này vào khai báo?'}
                        </h3>
                        <p className="mt-1 text-[12px] font-semibold leading-relaxed text-primary/50">
                            {pairCount > 1
                                ? 'Các mã kho vừa đổi nhóm chưa nằm trong nhóm thay thế của sản phẩm gốc. Thêm vào để lần sau hiện sẵn trong tab Sản phẩm.'
                                : 'Mã kho vừa chọn chưa nằm trong nhóm thay thế của sản phẩm gốc. Thêm vào để lần sau hiện sẵn trong tab Sản phẩm.'}
                        </p>
                    </div>
                </div>
                <div className="space-y-2 px-4 py-4">
                    {pairCount > 1 ? (
                        <div className="max-h-72 overflow-y-auto rounded-sm border border-primary/10 bg-white">
                            {promptPairs.map((pair, index) => {
                                const pairSourceLabel = getWarehousePickingCandidateLabel(pair.source);
                                const pairCandidateLabel = getWarehousePickingCandidateLabel(pair.candidate);

                                return (
                                    <div key={pair.askKey || `${pairSourceLabel}-${pairCandidateLabel}-${index}`} className="grid grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)] items-center gap-2 border-b border-primary/10 px-3 py-2.5 last:border-b-0">
                                        <div className="min-w-0">
                                            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-primary/35">Gốc</div>
                                            <div className="mt-0.5 truncate text-[12px] font-black text-primary" title={pairSourceLabel}>{pairSourceLabel}</div>
                                        </div>
                                        <span className="material-symbols-outlined text-center text-[16px] text-emerald-600">arrow_forward</span>
                                        <div className="min-w-0">
                                            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-emerald-700/50">Mới</div>
                                            <div className="mt-0.5 truncate text-[12px] font-black text-emerald-800" title={pairCandidateLabel}>{pairCandidateLabel}</div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <>
                            <div className="rounded-sm border border-primary/10 bg-primary/[0.02] p-3">
                                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-primary/35">Sản phẩm gốc</div>
                                <div className="mt-1 truncate text-[13px] font-black text-primary" title={sourceLabel}>{sourceLabel}</div>
                            </div>
                            <div className="rounded-sm border border-emerald-200 bg-emerald-50 p-3">
                                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-700/55">Sản phẩm vừa chọn</div>
                                <div className="mt-1 truncate text-[13px] font-black text-emerald-800" title={candidateLabel}>{candidateLabel}</div>
                            </div>
                        </>
                    )}
                </div>
                <div className="flex items-center justify-end gap-2 border-t border-primary/10 px-4 py-3">
                    <button
                        type="button"
                        onClick={onDismiss}
                        disabled={submitting}
                        className="h-10 rounded-sm border border-primary/15 bg-white px-4 text-[13px] font-bold text-primary/55 transition-all hover:border-primary/25 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        Không thêm
                    </button>
                    <button
                        type="button"
                        onClick={onConfirm}
                        disabled={submitting}
                        className={`inline-flex h-10 items-center justify-center gap-2 rounded-sm px-4 text-[13px] font-black text-white transition-all ${
                            submitting
                                ? 'cursor-not-allowed bg-emerald-300'
                                : 'bg-emerald-600 shadow-sm hover:bg-emerald-700'
                        }`}
                    >
                        <span className={`material-symbols-outlined text-[18px] ${submitting ? 'animate-refresh-spin' : ''}`}>
                            {submitting ? 'progress_activity' : 'add_link'}
                        </span>
                        {submitting
                            ? 'Đang thêm...'
                            : (pairCount > 1 ? `Thêm ${formatNumber(pairCount)} mã vào mã thay thế` : 'Thêm vào mã thay thế')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

const WarehousePickingReplacementLeavePrompt = ({
    open,
    changedCount,
    saving,
    onSave,
    onDiscard,
    onStay,
}) => {
    if (!open || typeof document === 'undefined') return null;

    return createPortal(
        <div className="fixed inset-0 z-[100030] flex items-end justify-center bg-slate-950/35 px-3 py-0 backdrop-blur-[2px] sm:items-center sm:py-6">
            <div className="w-full max-w-md overflow-hidden rounded-t-[22px] border border-primary/10 bg-white shadow-2xl sm:rounded-sm">
                <div className="border-b border-primary/10 bg-primary/[0.03] px-5 py-4">
                    <div className="text-[10px] font-black uppercase tracking-[0.16em] text-primary/40">Đổi khi nhặt hàng</div>
                    <h3 className="mt-1 text-[18px] font-black text-primary">Lưu thay đổi trước khi thoát?</h3>
                    <p className="mt-2 text-[13px] font-semibold leading-relaxed text-primary/55">
                        Có {formatNumber(changedCount)} dòng đang lấy khác mã gốc. Lưu vào đơn trước khi thoát, hoặc thoát không lưu nếu muốn bỏ các đổi mã này.
                    </p>
                </div>
                <div className="grid gap-2 px-5 py-4 sm:grid-cols-[1fr_auto]">
                    <button
                        type="button"
                        onClick={onSave}
                        disabled={saving}
                        className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-[14px] bg-emerald-600 px-4 text-[13px] font-black uppercase tracking-[0.08em] text-white transition-all hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-55 sm:col-span-2"
                    >
                        <span className={`material-symbols-outlined text-[18px] ${saving ? 'animate-refresh-spin' : ''}`}>
                            {saving ? 'progress_activity' : 'save'}
                        </span>
                        Lưu rồi thoát
                    </button>
                    <button
                        type="button"
                        onClick={onDiscard}
                        disabled={saving}
                        className="inline-flex min-h-[42px] items-center justify-center rounded-[14px] border border-rose-200 bg-rose-50 px-4 text-[12px] font-black uppercase tracking-[0.08em] text-rose-700 transition-all hover:bg-rose-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-55"
                    >
                        Thoát không lưu
                    </button>
                    <button
                        type="button"
                        onClick={onStay}
                        disabled={saving}
                        className="inline-flex min-h-[42px] items-center justify-center rounded-[14px] border border-primary/10 bg-white px-4 text-[12px] font-black uppercase tracking-[0.08em] text-primary transition-all hover:border-primary/25 hover:bg-primary/[0.03] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                        Ở lại
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

const getOrderCostTotalValue = (order) => {
    const parsedValue = Number(order?.cost_total ?? 0);
    return Number.isFinite(parsedValue) ? parsedValue : 0;
};

const normalizeImportCostRefreshAttributeValues = (value) => {
    if (Array.isArray(value)) {
        return value
            .map((entry) => String(entry ?? '').trim())
            .filter(Boolean);
    }

    if (value && typeof value === 'object') {
        return Object.values(value)
            .flatMap((entry) => normalizeImportCostRefreshAttributeValues(entry))
            .filter(Boolean);
    }

    const normalizedValue = String(value ?? '').trim();
    if (!normalizedValue) {
        return [];
    }

    if (
        (normalizedValue.startsWith('[') && normalizedValue.endsWith(']'))
        || (normalizedValue.startsWith('{') && normalizedValue.endsWith('}'))
    ) {
        try {
            const parsedValue = JSON.parse(normalizedValue);
            return normalizeImportCostRefreshAttributeValues(parsedValue);
        } catch {
            return [normalizedValue];
        }
    }

    return [normalizedValue];
};

const buildImportCostRefreshAttributeSummary = (product) => Array.from(new Set(
    (Array.isArray(product?.attribute_values) ? product.attribute_values : [])
        .flatMap((attributeValue) => normalizeImportCostRefreshAttributeValues(attributeValue?.value))
        .filter(Boolean)
)).join(' / ');

const buildImportCostRefreshProductEntries = (products = []) => {
    const entries = [];
    const seenIds = new Set();

    const pushEntry = (entry) => {
        const productId = Number(entry?.target_product_id ?? entry?.id ?? 0);
        if (!Number.isFinite(productId) || productId <= 0 || seenIds.has(productId)) {
            return;
        }

        seenIds.add(productId);

        const displayName = String(entry?.display_name ?? entry?.name ?? '').trim() || `Sản phẩm #${productId}`;
        const displaySku = String(entry?.display_sku ?? entry?.sku ?? '').trim();
        const parentProductId = Number(entry?.parent_product_id ?? 0);
        const variationCount = Math.max(Number(entry?.variation_count) || 0, 0);

        entries.push({
            id: productId,
            target_product_id: productId,
            display_name: displayName,
            display_sku: displaySku,
            parent_product_id: Number.isFinite(parentProductId) && parentProductId > 0 ? parentProductId : null,
            parent_product_name: String(entry?.parent_product_name ?? '').trim(),
            option_label: String(entry?.option_label ?? '').trim(),
            entry_kind: String(entry?.entry_kind ?? (parentProductId > 0 ? 'variation' : 'product')).trim() || 'product',
            type: String(entry?.type ?? '').trim(),
            cost_price: Number(entry?.cost_price ?? entry?.expected_cost ?? 0) || 0,
            expected_cost: entry?.expected_cost == null ? null : (Number(entry.expected_cost) || 0),
            variation_count: variationCount,
        });
    };

    (Array.isArray(products) ? products : []).forEach((rawProduct) => {
        if (!rawProduct || typeof rawProduct !== 'object') {
            return;
        }

        const baseId = Number(rawProduct?.id ?? rawProduct?.product_id ?? 0);
        if (!Number.isFinite(baseId) || baseId <= 0) {
            return;
        }

        const baseName = String(rawProduct?.name ?? '').trim() || `Sản phẩm #${baseId}`;
        const variations = Array.isArray(rawProduct?.variations) ? rawProduct.variations : [];

        pushEntry({
            id: baseId,
            target_product_id: baseId,
            name: baseName,
            display_name: baseName,
            sku: String(rawProduct?.sku ?? '').trim(),
            display_sku: String(rawProduct?.sku ?? '').trim(),
            type: rawProduct?.type,
            cost_price: rawProduct?.cost_price ?? rawProduct?.expected_cost ?? 0,
            expected_cost: rawProduct?.expected_cost,
            entry_kind: 'product',
            variation_count: variations.length,
        });

        variations.forEach((variation) => {
            const variationId = Number(variation?.id ?? 0);
            if (!Number.isFinite(variationId) || variationId <= 0) {
                return;
            }

            const optionLabel = buildImportCostRefreshAttributeSummary(variation);
            const variationName = String(variation?.name ?? '').trim();
            const displayName = optionLabel
                ? `${baseName} - ${optionLabel}`
                : `${baseName} - ${variationName || `Biến thể #${variationId}`}`;

            pushEntry({
                id: variationId,
                target_product_id: variationId,
                name: variationName || baseName,
                display_name: displayName,
                sku: String(variation?.sku ?? '').trim(),
                display_sku: String(variation?.sku ?? rawProduct?.sku ?? '').trim(),
                type: variation?.type,
                cost_price: variation?.cost_price ?? variation?.expected_cost ?? 0,
                expected_cost: variation?.expected_cost,
                parent_product_id: baseId,
                parent_product_name: baseName,
                option_label: optionLabel,
                entry_kind: 'variation',
            });
        });
    });

    return entries;
};

const formatDateTime = (value) => {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return `${date.toLocaleDateString('vi-VN')} ${date.toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    })}`;
};

const formatDateTimeParts = (value) => {
    if (!value) return { date: '-', time: '', text: '-' };

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        const rawText = String(value).trim();
        const [datePart = rawText, timePart = ''] = rawText.split(/\s+/, 2);
        return { date: datePart, time: timePart, text: rawText || '-' };
    }

    const datePart = date.toLocaleDateString('vi-VN');
    const timePart = date.toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });

    return {
        date: datePart,
        time: timePart,
        text: `${datePart} ${timePart}`,
    };
};

const formatPrintCountLabel = (value) => {
    const printCount = Math.max(Number.parseInt(value, 10) || 0, 0);

    if (printCount <= 0) return '';
    if (printCount === 1) return 'Đã in 1 lần';

    return `Đã in ${printCount} lần`;
};

const getCompactColumnLabelLines = (columnId, label) => {
    if (columnId === 'created_at') return ['Ngày', 'đặt'];
    if (columnId === 'shipping_dispatched_at') return ['Ngày gửi', 'VC'];
    if (columnId === 'shipping_tracking_code') return ['Mã vận', 'đơn'];
    return [label];
};

const shouldStackColumnLabel = (columnId) => (
    columnId === 'created_at'
    || columnId === 'shipping_dispatched_at'
    || columnId === 'shipping_tracking_code'
);

const getStatusDisplayLines = (label) => {
    const normalizedLabel = String(label || '').trim().toLowerCase();

    if (normalizedLabel === 'giao hàng thành công') {
        return ['Giao hàng', 'Thành công'];
    }

    return [label];
};

const MAIN_ORDER_KIND = 'official';
const DRAFT_ORDER_KIND = 'draft';
const DRAFT_ORDER_STATUS_COLOR = '#0369a1';
const RETURN_WORKBENCH_VIEW = 'return-staging';
const RETURN_FOLLOWUP_VIEW = 'return-followup';
const QUICK_SELECT_DUPLICATE_MESSAGE = 'Mã này đang trùng, cần nhập thêm ký tự để xác định chính xác.';
const SHIPPING_ALERTS_ENABLED = false;
const CANCEL_DISPATCH_ALLOWED_SHIPMENT_STATUSES = new Set([
    'created',
    'waiting_pickup',
    'picked_up',
    'shipped',
    'in_transit',
    'out_for_delivery',
]);
const CANCEL_DISPATCH_BLOCKED_ORDER_STATUSES = new Set([
    'completed',
    'pending_return',
    'returned',
    ORDER_STATUS_EXCHANGE_COMPLETED,
    ORDER_TYPE_PARTIAL_DELIVERY,
    'cancelled',
]);
const CANCEL_DISPATCH_STATUS_LABELS = {
    created: 'Mới tạo',
    waiting_pickup: 'Chờ lấy hàng',
    picked_up: 'Đã lấy hàng',
    shipped: 'Đã gửi hàng',
    in_transit: 'Đang trung chuyển',
    out_for_delivery: 'Đang giao hàng',
    delivered: 'Giao thành công',
    delivery_failed: 'Giao thất bại',
    returning: 'Đang hoàn',
    returned: 'Đã hoàn',
    canceled: 'Đã hủy',
};
const QUICK_DISPATCH_MODE_MANUAL = 'manual_shipment';
const QUICK_DISPATCH_MODE_OUTSIDE = 'outside_delivery';
const OUTSIDE_DELIVERY_UNPAID_FILTER_KEY = 'outside_delivery_unpaid';
const OUTSIDE_DELIVERY_TYPE_OPTIONS = [
    { value: 'xe_om', label: 'Xe ôm' },
    { value: 'xe_khach', label: 'Xe khách' },
    { value: 'tu_giao', label: 'Tự giao' },
    { value: 'khac', label: 'Khác' },
];
const OUTSIDE_DELIVERY_TYPE_LABELS = OUTSIDE_DELIVERY_TYPE_OPTIONS.reduce((accumulator, option) => {
    accumulator[option.value] = option.label;
    return accumulator;
}, {});

const isDraftOrder = (orderKind) => String(orderKind || MAIN_ORDER_KIND) === DRAFT_ORDER_KIND;
const getOrderDisplayTimestamp = (order) => order?.displayed_at || order?.created_at || null;
const getTargetListView = (orderKind) => (isDraftOrder(orderKind) ? 'draft' : 'main');
const getOrderListViewFromParams = (params) => {
    const view = params?.get('view');
    return ['draft', 'trash', RETURN_FOLLOWUP_VIEW, RETURN_WORKBENCH_VIEW].includes(view) ? view : 'main';
};
const buildOrderListUrl = (view = 'main') => {
    if (view === 'draft') return '/admin/orders?view=draft';
    if (view === 'trash') return '/admin/orders?view=trash';
    if (view === RETURN_FOLLOWUP_VIEW) return `/admin/orders?view=${RETURN_FOLLOWUP_VIEW}`;
    if (view === RETURN_WORKBENCH_VIEW) return `/admin/orders?view=${RETURN_WORKBENCH_VIEW}`;
    return '/admin/orders';
};
const parseOrderIdList = (value) => {
    const rawItems = Array.isArray(value) ? value : String(value || '').split(',');
    const seen = new Set();

    return rawItems.reduce((result, item) => {
        const normalized = Number.parseInt(String(item || '').trim(), 10);
        if (!Number.isInteger(normalized) || normalized <= 0 || seen.has(normalized)) {
            return result;
        }

        seen.add(normalized);
        result.push(normalized);
        return result;
    }, []);
};
const areOrderIdListsEqual = (left = [], right = []) => (
    left.length === right.length && left.every((value, index) => Number(value) === Number(right[index]))
);
const parseOrderListRouteScope = (search = '') => {
    const params = new URLSearchParams(search);
    const orderIds = parseOrderIdList(params.get('order_ids'));
    const focusOrderId = parseOrderIdList(params.get('focus_order_id'))[0] || null;

    return {
        orderIds,
        focusOrderId,
        batchReturnDocumentNumber: String(params.get('batch_return_document_number') || '').trim(),
        reportScopeKey: String(params.get('report_scope_key') || '').trim(),
    };
};
const resolveOrderTypeFilterCandidate = (value) => {
    if (Array.isArray(value)) {
        return '';
    }

    if (value && typeof value === 'object') {
        if (value.value !== undefined && value.value !== null) {
            return value.value;
        }

        if (value.id !== undefined && value.id !== null) {
            return value.id;
        }
    }

    return value;
};
const normalizeOrderTypeFilterValues = (value) => {
    const rawValues = Array.isArray(value)
        ? value
        : (
            value && typeof value === 'object'
                ? [value]
                : String(value || '').split(',')
        );
    const seen = new Set();

    return rawValues.reduce((result, item) => {
        const candidate = String(resolveOrderTypeFilterCandidate(item) ?? '').trim();
        if (!candidate) {
            return result;
        }

        const normalized = normalizeOrderType(candidate);
        if (normalized === ORDER_TYPE_STANDARD && candidate !== ORDER_TYPE_STANDARD) {
            return result;
        }
        if (seen.has(normalized)) {
            return result;
        }

        seen.add(normalized);
        result.push(normalized);
        return result;
    }, []);
};
const createDefaultOrderFilters = (search = '', orderIds = []) => ({
    search_terms: parseKeywordTokens(search),
    search_input: '',
    status: [],
    status_exclude: [],
    customer_name: '',
    order_number: '',
    created_at_from: '',
    created_at_to: '',
    customer_phone: '',
    order_type: [],
    profit_manager_id: '',
    shipping_address: '',
    shipping_carrier_code: '',
    export_slip_state: '',
    return_slip_state: '',
    shipping_dispatched_from: '',
    shipping_dispatched_to: '',
    [OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]: false,
    attributes: {},
    order_ids: parseOrderIdList(orderIds),
    inventory_product_ids: [],
    inventory_stock_scope: '',
});

const normalizeOrderListFilterValues = (value) => {
    const rawValues = Array.isArray(value)
        ? value
        : String(value || '').split(',');
    const seen = new Set();

    return rawValues.reduce((result, item) => {
        const normalized = String(item || '').trim();
        if (!normalized) {
            return result;
        }

        if (seen.has(normalized)) {
            return result;
        }

        seen.add(normalized);
        result.push(normalized);
        return result;
    }, []);
};

const normalizeInventoryOrderScope = (value) => {
    const normalized = String(value || '').trim();
    return INVENTORY_ORDER_SCOPE_VALUES.has(normalized) ? normalized : '';
};

const normalizeOrderListAttributeFilters = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {};
    }

    return Object.entries(value).reduce((result, [attributeId, attributeValues]) => {
        const normalizedValues = normalizeOrderListFilterValues(attributeValues);
        if (!normalizedValues.length) {
            return result;
        }

        result[attributeId] = normalizedValues;
        return result;
    }, {});
};

const normalizeStoredOrderFilters = (value, fallbackSearch = '', orderIds = []) => {
    const defaults = createDefaultOrderFilters(fallbackSearch, orderIds);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return defaults;
    }

    return {
        ...defaults,
        search_terms: parseKeywordTokens(value.search_terms),
        search_input: String(value.search_input || ''),
        status: normalizeOrderListFilterValues(value.status),
        status_exclude: normalizeOrderListFilterValues(value.status_exclude),
        customer_name: String(value.customer_name || ''),
        order_number: String(value.order_number || ''),
        created_at_from: String(value.created_at_from || ''),
        created_at_to: String(value.created_at_to || ''),
        customer_phone: String(value.customer_phone || ''),
        order_type: normalizeOrderTypeFilterValues(value.order_type),
        profit_manager_id: String(value.profit_manager_id || ''),
        shipping_address: String(value.shipping_address || ''),
        shipping_carrier_code: String(value.shipping_carrier_code || ''),
        export_slip_state: String(value.export_slip_state || ''),
        return_slip_state: String(value.return_slip_state || ''),
        shipping_dispatched_from: String(value.shipping_dispatched_from || ''),
        shipping_dispatched_to: String(value.shipping_dispatched_to || ''),
        [OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]: Boolean(value[OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]),
        attributes: normalizeOrderListAttributeFilters(value.attributes),
        order_ids: orderIds.length ? parseOrderIdList(orderIds) : parseOrderIdList(value.order_ids),
        inventory_product_ids: parseOrderIdList(value.inventory_product_ids),
        inventory_stock_scope: normalizeInventoryOrderScope(value.inventory_stock_scope),
    };
};

const normalizeStoredOrderPagination = (value) => ({
    current_page: Math.max(1, Number.parseInt(value?.current_page, 10) || 1),
    last_page: 1,
    total: 0,
    per_page: Math.max(1, Number.parseInt(value?.per_page, 10) || 20),
});

const createEmptyOrderListSummary = () => ({
    order_count: 0,
    total_price: 0,
    shipping_fee_recorded: 0,
    shipping_fee_estimated: 0,
    shipping_fee_total: 0,
    shipping_fee: 0,
    goods_total: 0,
    report_revenue_total: 0,
    report_cost_total: 0,
    report_profit_total: 0,
});

const ORDER_SUMMARY_COMPACT_LABELS = {
    order_count: 'Tổng đơn',
    total_price: 'Tổng tiền đơn',
    shipping_fee_recorded: 'Ship đã có',
    shipping_fee_estimated: 'Ship tạm tính',
    shipping_fee_total: 'Tổng ship',
    shipping_fee: 'Tổng ship',
    goods_total: 'Tổng tiền hàng',
    report_revenue_total: 'Doanh thu báo cáo',
    report_cost_total: 'Tiền hàng thực tế',
    report_profit_total: 'Lãi lỗ báo cáo',
};

const normalizeOrderListSummary = (value, fallbackCount = 0) => {
    const parsedCount = Number.parseInt(value?.order_count, 10);
    const parsedFallbackCount = Number.parseInt(fallbackCount, 10);
    const parsedTotalPrice = Number(value?.total_price);
    const parsedShippingFeeRecorded = Number(value?.shipping_fee_recorded);
    const parsedShippingFeeEstimated = Number(value?.shipping_fee_estimated);
    const parsedShippingFeeTotal = Number(value?.shipping_fee_total ?? value?.shipping_fee);
    const parsedShippingFee = Number(value?.shipping_fee);
    const parsedGoodsTotal = Number(value?.goods_total);
    const parsedReportRevenueTotal = Number(value?.report_revenue_total);
    const parsedReportCostTotal = Number(value?.report_cost_total);
    const parsedReportProfitTotal = Number(value?.report_profit_total);
    const normalizedShippingFeeRecorded = Number.isFinite(parsedShippingFeeRecorded) ? parsedShippingFeeRecorded : 0;
    const normalizedShippingFeeEstimated = Number.isFinite(parsedShippingFeeEstimated) ? parsedShippingFeeEstimated : 0;
    const normalizedShippingFeeTotal = Number.isFinite(parsedShippingFeeTotal)
        ? parsedShippingFeeTotal
        : (
            Number.isFinite(parsedShippingFee)
                ? parsedShippingFee
                : (normalizedShippingFeeRecorded + normalizedShippingFeeEstimated)
        );

    return {
        order_count: Math.max(0, Number.isFinite(parsedCount) ? parsedCount : (Number.isFinite(parsedFallbackCount) ? parsedFallbackCount : 0)),
        total_price: Number.isFinite(parsedTotalPrice) ? parsedTotalPrice : 0,
        shipping_fee_recorded: normalizedShippingFeeRecorded,
        shipping_fee_estimated: normalizedShippingFeeEstimated,
        shipping_fee_total: normalizedShippingFeeTotal,
        shipping_fee: normalizedShippingFeeTotal,
        goods_total: Number.isFinite(parsedGoodsTotal) ? parsedGoodsTotal : 0,
        report_revenue_total: Number.isFinite(parsedReportRevenueTotal) ? parsedReportRevenueTotal : 0,
        report_cost_total: Number.isFinite(parsedReportCostTotal) ? parsedReportCostTotal : 0,
        report_profit_total: Number.isFinite(parsedReportProfitTotal) ? parsedReportProfitTotal : 0,
    };
};

const normalizeFastReturnTimestamp = (value) => {
    const timestamp = Date.parse(value || '');
    return Number.isFinite(timestamp) ? timestamp : 0;
};

const isFreshOrderListFastReturnState = (value) => (
    Date.now() - normalizeFastReturnTimestamp(value?.updated_at) <= ORDER_LIST_FAST_RETURN_TTL_MS
);

const normalizeFastReturnPagination = (value, fallback = {}) => ({
    current_page: Math.max(1, Number.parseInt(value?.current_page ?? fallback.current_page, 10) || 1),
    last_page: Math.max(1, Number.parseInt(value?.last_page ?? fallback.last_page, 10) || 1),
    total: Math.max(0, Number.parseInt(value?.total ?? fallback.total, 10) || 0),
    per_page: Math.max(1, Number.parseInt(value?.per_page ?? fallback.per_page, 10) || 20),
});

const buildOrderListFastReturnScopeKey = ({ view, accountId, filters, pagination } = {}) => {
    const normalizedPagination = normalizeFastReturnPagination(pagination);

    return JSON.stringify({
        view: view || 'main',
        account_id: String(accountId || ''),
        filters: normalizeStoredOrderFilters(filters),
        page: normalizedPagination.current_page,
        per_page: normalizedPagination.per_page,
    });
};

const normalizeOptimisticOrderItem = (item = {}, index = 0) => {
    const productId = Number(item.product_id) || null;
    const actualProductId = Number(item.actual_product_id) || null;
    const name = String(item.product_name_snapshot || item.name || '').trim();
    const sku = String(item.product_sku_snapshot || item.sku || '').trim();
    const actualName = String(item.actual_product_name_snapshot || item.actual_name || '').trim();
    const actualSku = String(item.actual_product_sku_snapshot || item.actual_sku || '').trim();

    return {
        id: item.id || item.order_item_id || `optimistic-${productId || index}-${index + 1}`,
        order_id: item.order_id || null,
        product_id: productId,
        actual_product_id: actualProductId,
        product_name_snapshot: name,
        product_sku_snapshot: sku,
        actual_product_name_snapshot: actualName,
        actual_product_sku_snapshot: actualSku,
        sort_order: Number(item.sort_order) || index + 1,
        quantity: Number(item.quantity) || 0,
        price: Number(item.price) || 0,
        product: productId ? { id: productId, name, sku } : null,
        actual_product: actualProductId ? { id: actualProductId, name: actualName, sku: actualSku } : null,
    };
};

const buildOptimisticOrderListRow = (handoff = {}) => {
    const order = handoff.order || {};
    const submittedItems = Array.isArray(handoff.items) ? handoff.items : [];
    const orderKind = order.order_kind || handoff.order_kind || MAIN_ORDER_KIND;

    return {
        ...order,
        id: Number(order.id) || null,
        order_kind: orderKind,
        order_type: normalizeOrderType(order.order_type || ORDER_TYPE_STANDARD),
        customer_name: order.customer_name || '',
        customer_phone: order.customer_phone || '',
        shipping_address: order.shipping_address || '',
        status: order.status || 'new',
        source: order.source || UNKNOWN_ORDER_SOURCE,
        total_price: Number(order.total_price) || 0,
        cost_total: Number(order.cost_total) || 0,
        internal_shipping_fee: Number(order.internal_shipping_fee ?? order.shipping_fee) || 0,
        shipping_fee: Number(order.shipping_fee ?? order.internal_shipping_fee) || 0,
        print_count: Number(order.print_count) || 0,
        displayed_at: order.displayed_at || order.officialized_at || order.draft_created_at || order.created_at || new Date().toISOString(),
        active_shipment: order.active_shipment || null,
        activeShipment: order.activeShipment || null,
        inventory_slip_summary: order.inventory_slip_summary || null,
        items: (Array.isArray(order.items) && order.items.length ? order.items : submittedItems)
            .map(normalizeOptimisticOrderItem),
        is_optimistic_saved_order: true,
    };
};

const mergeSavedOrderIntoFastReturnOrders = (orders = [], savedRow = null, mode = 'create') => {
    if (!savedRow?.id) {
        return Array.isArray(orders) ? orders : [];
    }

    const normalizedOrders = Array.isArray(orders) ? orders : [];
    const existingIndex = normalizedOrders.findIndex((order) => Number(order?.id) === Number(savedRow.id));
    const withoutSavedOrder = normalizedOrders.filter((order) => Number(order?.id) !== Number(savedRow.id));

    if (mode === 'update' && existingIndex >= 0) {
        const nextOrders = [...normalizedOrders];
        nextOrders[existingIndex] = {
            ...normalizedOrders[existingIndex],
            ...savedRow,
            items: savedRow.items?.length ? savedRow.items : normalizedOrders[existingIndex]?.items,
        };
        return nextOrders;
    }

    return [savedRow, ...withoutSavedOrder];
};

const mergeSavedOrderIntoFastReturnSummary = (summary, savedRow, mode = 'create') => {
    const normalizedSummary = normalizeOrderListSummary(summary);
    if (!savedRow?.id || mode === 'update') {
        return normalizedSummary;
    }

    const shippingFee = Number(savedRow.internal_shipping_fee ?? savedRow.shipping_fee) || 0;
    const totalPrice = Number(savedRow.total_price) || 0;
    const costTotal = Number(savedRow.cost_total) || 0;

    return {
        ...normalizedSummary,
        order_count: normalizedSummary.order_count + 1,
        total_price: normalizedSummary.total_price + totalPrice,
        shipping_fee_recorded: normalizedSummary.shipping_fee_recorded + shippingFee,
        shipping_fee_total: normalizedSummary.shipping_fee_total + shippingFee,
        shipping_fee: normalizedSummary.shipping_fee + shippingFee,
        goods_total: normalizedSummary.goods_total + costTotal,
        report_revenue_total: normalizedSummary.report_revenue_total + totalPrice,
        report_cost_total: normalizedSummary.report_cost_total + costTotal,
    };
};

const readAndClearSavedOrderHandoff = ({ expectedView, accountId } = {}) => {
    if (typeof window === 'undefined') {
        return null;
    }

    try {
        const rawValue = window.sessionStorage.getItem(ORDER_LIST_SAVED_ORDER_HANDOFF_STORAGE_KEY);
        if (!rawValue) {
            return null;
        }

        window.sessionStorage.removeItem(ORDER_LIST_SAVED_ORDER_HANDOFF_STORAGE_KEY);
        const parsedValue = JSON.parse(rawValue);
        if (!parsedValue || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) {
            return null;
        }

        if (!isFreshOrderListFastReturnState(parsedValue)) {
            return null;
        }

        if (String(parsedValue.account_id || '') !== String(accountId || '')) {
            return null;
        }

        if (String(parsedValue.view || '') !== String(expectedView || '')) {
            return null;
        }

        return parsedValue;
    } catch (error) {
        console.warn('Cannot restore saved order handoff.', error);
        return null;
    }
};

const readOrderListFastReturnState = ({ expectedView, accountId, expectedFilters, fallbackPagination } = {}) => {
    if (typeof window === 'undefined') {
        return null;
    }

    try {
        const rawValue = window.sessionStorage.getItem(ORDER_LIST_FAST_RETURN_STORAGE_KEY);
        if (!rawValue) {
            return null;
        }

        const parsedValue = JSON.parse(rawValue);
        if (!parsedValue || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) {
            return null;
        }

        if (!isFreshOrderListFastReturnState(parsedValue)) {
            window.sessionStorage.removeItem(ORDER_LIST_FAST_RETURN_STORAGE_KEY);
            return null;
        }

        if (String(parsedValue.account_id || '') !== String(accountId || '')) {
            return null;
        }

        if (String(parsedValue.view || '') !== String(expectedView || '')) {
            return null;
        }

        const expectedScopeKey = buildOrderListFastReturnScopeKey({
            view: expectedView,
            accountId,
            filters: expectedFilters,
            pagination: fallbackPagination,
        });
        const parsedScopeKey = parsedValue.scope_key || buildOrderListFastReturnScopeKey({
            view: parsedValue.view,
            accountId: parsedValue.account_id,
            filters: parsedValue.filters,
            pagination: parsedValue.pagination,
        });

        if (parsedScopeKey !== expectedScopeKey) {
            return null;
        }

        return {
            orders: Array.isArray(parsedValue.orders) ? parsedValue.orders : [],
            summary: normalizeOrderListSummary(parsedValue.summary, parsedValue.pagination?.total),
            outsideDeliveryUnpaidSummary: normalizeOrderListSummary(parsedValue.outside_delivery_unpaid_summary),
            pagination: normalizeFastReturnPagination(parsedValue.pagination, fallbackPagination),
        };
    } catch (error) {
        console.warn('Cannot restore order list fast-return state.', error);
        return null;
    }
};

const buildInitialOrderListFastReturnState = ({ expectedView, accountId, expectedFilters, fallbackPagination } = {}) => {
    const fastReturnState = readOrderListFastReturnState({
        expectedView,
        accountId,
        expectedFilters,
        fallbackPagination,
    });
    const savedOrderHandoff = readAndClearSavedOrderHandoff({ expectedView, accountId });

    if (!fastReturnState && !savedOrderHandoff) {
        return null;
    }

    const baseState = fastReturnState || {
        orders: [],
        summary: createEmptyOrderListSummary(),
        outsideDeliveryUnpaidSummary: createEmptyOrderListSummary(),
        pagination: normalizeFastReturnPagination(fallbackPagination),
    };

    if (!savedOrderHandoff) {
        return baseState;
    }

    const savedRow = buildOptimisticOrderListRow(savedOrderHandoff);
    const mode = savedOrderHandoff.mode || 'create';
    const orders = mergeSavedOrderIntoFastReturnOrders(baseState.orders, savedRow, mode);
    const summary = mergeSavedOrderIntoFastReturnSummary(baseState.summary, savedRow, mode);
    const pagination = {
        ...baseState.pagination,
        total: Math.max(
            orders.length,
            Number(baseState.pagination?.total) + (mode === 'update' ? 0 : 1)
        ),
    };

    return {
        ...baseState,
        orders,
        summary,
        pagination,
    };
};

const writeOrderListFastReturnState = ({
    view,
    accountId,
    filters,
    orders,
    summary,
    outsideDeliveryUnpaidSummary,
    pagination,
} = {}) => {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        const normalizedPagination = normalizeFastReturnPagination(pagination);
        const normalizedFilters = normalizeStoredOrderFilters(filters);

        window.sessionStorage.setItem(ORDER_LIST_FAST_RETURN_STORAGE_KEY, JSON.stringify({
            view,
            account_id: accountId || '',
            filters: normalizedFilters,
            scope_key: buildOrderListFastReturnScopeKey({
                view,
                accountId,
                filters: normalizedFilters,
                pagination: normalizedPagination,
            }),
            orders: Array.isArray(orders) ? orders.slice(0, 100) : [],
            summary: normalizeOrderListSummary(summary, pagination?.total),
            outside_delivery_unpaid_summary: normalizeOrderListSummary(outsideDeliveryUnpaidSummary),
            pagination: normalizedPagination,
            updated_at: new Date().toISOString(),
        }));
    } catch (error) {
        console.warn('Cannot persist order list fast-return state.', error);
    }
};

const buildOrderStatusFilterSelections = (value, statusMap) => (
    normalizeOrderListFilterValues(value).map((statusCode) => ({
        code: statusCode,
        name: statusMap.get(String(statusCode))?.name || statusCode,
    }))
);

const removeOrderListFilterValue = (sourceFilters, key, value = null) => {
    const nextFilters = {
        ...sourceFilters,
        status: normalizeOrderListFilterValues(sourceFilters?.status),
        status_exclude: normalizeOrderListFilterValues(sourceFilters?.status_exclude),
        order_type: normalizeOrderTypeFilterValues(sourceFilters?.order_type),
        order_ids: parseOrderIdList(sourceFilters?.order_ids),
        inventory_product_ids: parseOrderIdList(sourceFilters?.inventory_product_ids),
        inventory_stock_scope: normalizeInventoryOrderScope(sourceFilters?.inventory_stock_scope),
        attributes: { ...(sourceFilters?.attributes || {}) },
    };

    if (key === 'attributes') {
        delete nextFilters.attributes[value?.attrId];
        return nextFilters;
    }

    if (key === 'status') {
        nextFilters.status = value == null
            ? []
            : nextFilters.status.filter((statusCode) => String(statusCode) !== String(value));
        return nextFilters;
    }

    if (key === 'status_exclude') {
        nextFilters.status_exclude = value == null
            ? []
            : nextFilters.status_exclude.filter((statusCode) => String(statusCode) !== String(value));
        return nextFilters;
    }

    if (key === 'order_type') {
        nextFilters.order_type = [];
        return nextFilters;
    }

    if (key === 'date') {
        nextFilters.created_at_from = '';
        nextFilters.created_at_to = '';
        return nextFilters;
    }

    if (key === 'shipping_date') {
        nextFilters.shipping_dispatched_from = '';
        nextFilters.shipping_dispatched_to = '';
        return nextFilters;
    }

    if (key === 'order_ids') {
        nextFilters.order_ids = [];
        return nextFilters;
    }

    if (key === 'inventory_drilldown') {
        nextFilters.inventory_product_ids = [];
        nextFilters.inventory_stock_scope = '';
        return nextFilters;
    }

    if (key === OUTSIDE_DELIVERY_UNPAID_FILTER_KEY) {
        nextFilters[OUTSIDE_DELIVERY_UNPAID_FILTER_KEY] = false;
        return nextFilters;
    }

    nextFilters[key] = '';
    return nextFilters;
};

const readPersistedOrderListState = ({ expectedView = 'main', fallbackSearch = '', orderIds = [] } = {}) => {
    const fallbackState = {
        filters: createDefaultOrderFilters(fallbackSearch, orderIds),
        pagination: normalizeStoredOrderPagination(),
        hasState: false,
    };

    if (typeof window === 'undefined' || orderIds.length > 0) {
        return fallbackState;
    }

    try {
        const rawValue = window.sessionStorage.getItem(ORDER_LIST_VIEW_STATE_STORAGE_KEY);
        if (!rawValue) {
            return fallbackState;
        }

        const parsedValue = JSON.parse(rawValue);
        if (!parsedValue || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) {
            return fallbackState;
        }

        const storedView = String(parsedValue.view || 'main');
        if (storedView !== expectedView) {
            return fallbackState;
        }

        return {
            filters: normalizeStoredOrderFilters(parsedValue.filters, fallbackSearch, orderIds),
            pagination: normalizeStoredOrderPagination(parsedValue.pagination),
            hasState: true,
        };
    } catch (error) {
        console.warn('Cannot restore persisted order list state.', error);
        try {
            window.sessionStorage.removeItem(ORDER_LIST_VIEW_STATE_STORAGE_KEY);
        } catch {
            // Ignore storage cleanup errors.
        }
        return fallbackState;
    }
};

const writePersistedOrderListState = ({ view = 'main', filters, pagination } = {}) => {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        window.sessionStorage.setItem(ORDER_LIST_VIEW_STATE_STORAGE_KEY, JSON.stringify({
            view,
            filters: normalizeStoredOrderFilters(filters),
            pagination: normalizeStoredOrderPagination(pagination),
            updated_at: new Date().toISOString(),
        }));
    } catch (error) {
        console.warn('Cannot persist order list state.', error);
    }
};

const clearPersistedOrderListState = () => {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        window.sessionStorage.removeItem(ORDER_LIST_VIEW_STATE_STORAGE_KEY);
    } catch {
        // Ignore storage cleanup errors.
    }
};

const buildOrderSearchTerms = (filters = {}) => (
    buildActiveKeywordTokens(filters?.search_terms, filters?.search_input)
);

const ensureOrderListFinancialColumnPreference = (storageKey = ORDER_LIST_STORAGE_KEY) => {
    if (typeof window === 'undefined') {
        return;
    }

    const columnOrderStorageKey = `${storageKey}_column_order`;
    const savedOrderRaw = window.localStorage.getItem(columnOrderStorageKey);

    if (!savedOrderRaw) {
        return;
    }

    try {
        const savedOrder = JSON.parse(savedOrderRaw);

        if (!Array.isArray(savedOrder)) {
            return;
        }

        const nextOrder = [...savedOrder];
        let hasChanges = false;

        const insertMissingColumn = (columnId, anchorColumnIds = []) => {
            if (nextOrder.includes(columnId)) {
                return;
            }

            let insertAt = nextOrder.length;
            for (const anchorColumnId of anchorColumnIds) {
                const anchorIndex = nextOrder.indexOf(anchorColumnId);
                if (anchorIndex !== -1) {
                    insertAt = anchorIndex + 1;
                    break;
                }
            }

            nextOrder.splice(insertAt, 0, columnId);
            hasChanges = true;
        };

        insertMissingColumn(ORDER_COST_TOTAL_COLUMN_ID, ['total_price']);
        insertMissingColumn(SHIPPING_FEE_COLUMN_ID, [ORDER_COST_TOTAL_COLUMN_ID, 'total_price']);
        insertMissingColumn(ORDER_SOURCE_COLUMN_ID, ['customer']);
        insertMissingColumn(ORDER_PROFIT_CENTER_COLUMN_ID, [ORDER_SOURCE_COLUMN_ID, 'customer']);

        if (hasChanges) {
            window.localStorage.setItem(columnOrderStorageKey, JSON.stringify(nextOrder));
        }
    } catch {
        // Ignore invalid persisted table preferences and fall back to defaults.
    }
};

const normalizeQuickDispatchMode = (value) => (
    value === QUICK_DISPATCH_MODE_OUTSIDE ? QUICK_DISPATCH_MODE_OUTSIDE : QUICK_DISPATCH_MODE_MANUAL
);

const normalizeOutsideDeliveryMeta = (value) => {
    if (!value) {
        return null;
    }

    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === 'object' ? parsed : null;
        } catch (error) {
            return null;
        }
    }

    return typeof value === 'object' ? value : null;
};

const formatOutsideDeliveryTypeLabel = (value) => (
    OUTSIDE_DELIVERY_TYPE_LABELS[String(value || '').trim()] || 'Khác'
);

const formatOutsideDeliverySummary = (value) => {
    const meta = normalizeOutsideDeliveryMeta(value);
    if (!meta) {
        return '';
    }

    const parts = ['Gửi ngoài'];
    if (meta.delivery_type) {
        parts.push(formatOutsideDeliveryTypeLabel(meta.delivery_type));
    }
    if (meta.contact_name) {
        parts.push(String(meta.contact_name).trim());
    }

    return parts.join(' · ');
};

const resolveOrderInternalShippingFee = (order) => {
    const outsideMeta = normalizeOutsideDeliveryMeta(order?.external_delivery_meta);
    const directValue = Number(order?.internal_shipping_fee);
    const activeShipmentValue = Number(order?.active_shipment?.shipping_cost);
    const outsideValue = Number(outsideMeta?.shipping_cost);
    const resolvedValues = [directValue, activeShipmentValue, outsideValue]
        .filter((value) => Number.isFinite(value))
        .map((value) => Math.max(0, value));

    if (!resolvedValues.length) {
        return 0;
    }

    return Math.max(...resolvedValues);
};

const parseWholeShippingCostInput = (value) => normalizeWholeMoneyNumber(value);

const hasLegacyQuickDispatchMarker = (order) => Boolean(
    order?.shipping_tracking_code
    || order?.shipping_carrier_code
    || order?.shipping_carrier_name
    || order?.shipping_dispatched_at
    || order?.shipping_status
    || normalizeOutsideDeliveryMeta(order?.external_delivery_meta)
);

const buildQuickDispatchLockedMessage = (order) => {
    const activeShipment = order?.active_shipment || null;
    if (activeShipment) {
        return `Đã có vận đơn ${activeShipment.shipment_number || activeShipment.carrier_tracking_code || activeShipment.tracking_number || ''}`.trim();
    }

    const outsideSummary = formatOutsideDeliverySummary(order?.external_delivery_meta);
    if (outsideSummary) {
        return `Đã ghi nhận ${outsideSummary}.`;
    }

    if (order?.shipping_tracking_code) {
        return `Đã có mã vận đơn ${order.shipping_tracking_code}.`;
    }

    if (order?.shipping_carrier_name) {
        return `Đã ghi nhận gửi hàng qua ${order.shipping_carrier_name}.`;
    }

    return 'Đơn này đã được ghi nhận gửi hàng trước đó.';
};

const isQuickDispatchRowValid = (row) => {
    const shippingCost = parseWholeShippingCostInput(row.shipping_cost);
    if (String(row.shipping_cost ?? '').trim() === '' || shippingCost === null || shippingCost < 0) {
        return false;
    }

    if (normalizeQuickDispatchMode(row.mode) === QUICK_DISPATCH_MODE_OUTSIDE) {
        return Boolean(String(row.outside_delivery_type || '').trim());
    }

    return Boolean(
        String(row.tracking_number || '').trim()
        && String(row.carrier_name || '').trim()
    );
};

const buildOrderListRequestParams = ({
    filters,
    sortConfig,
    page = 1,
    perPage = 20,
    isMainView = true,
    isDraftView = false,
    isTrashView = false,
    scopedOrderIds = null,
    selectedOnlyIds = [],
    canViewCustomerPhone = true,
}) => {
    const baseScopedIds = Array.isArray(scopedOrderIds)
        ? parseOrderIdList(scopedOrderIds)
        : parseOrderIdList(filters?.order_ids);
    const parsedSelectedOnlyIds = parseOrderIdList(selectedOnlyIds);
    const effectiveScopedIds = parsedSelectedOnlyIds.length > 0
        ? (
            baseScopedIds.length > 0
                ? parsedSelectedOnlyIds.filter((id) => baseScopedIds.includes(id))
                : parsedSelectedOnlyIds
        )
        : baseScopedIds;
    const searchTerms = buildOrderSearchTerms(filters);
    const shouldUseCustomerNameSearchScope = shouldScopeOrderSearchToCustomerName(searchTerms);
    const shouldUseCustomerPhoneSearchScope = canViewCustomerPhone && shouldScopeOrderSearchToCustomerPhone(searchTerms);

    const params = {
        page,
        per_page: effectiveScopedIds.length
            ? Math.max(perPage, effectiveScopedIds.length)
            : perPage,
        trashed: isTrashView ? 1 : 0,
        sort_by: sortConfig.direction === 'none' ? 'created_at' : sortConfig.key,
        sort_order: sortConfig.direction === 'none' ? 'desc' : sortConfig.direction,
    };

    if (isDraftView) {
        params.order_kind = DRAFT_ORDER_KIND;
    }

    if (isMainView && filters?.[OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]) {
        params[OUTSIDE_DELIVERY_UNPAID_FILTER_KEY] = 1;
    }

    if (searchTerms.length) {
        params.search = serializeKeywordTokens(searchTerms);
        params.search_terms = searchTerms;
        if (shouldUseCustomerPhoneSearchScope) {
            params.search_scope = ORDER_CUSTOMER_PHONE_SEARCH_SCOPE;
        } else if (shouldUseCustomerNameSearchScope) {
            params.search_scope = ORDER_CUSTOMER_NAME_SEARCH_SCOPE;
        }
    }
    if (effectiveScopedIds.length) params.order_ids = effectiveScopedIds.join(',');
    if (filters.status?.length) params.status = normalizeOrderListFilterValues(filters.status).join(',');
    if (filters.status_exclude?.length) params.status_exclude = normalizeOrderListFilterValues(filters.status_exclude).join(',');
    if (filters.customer_name?.trim()) params.customer_name = filters.customer_name.trim();
    if (filters.order_number?.trim()) params.order_number = filters.order_number.trim();
    if (canViewCustomerPhone && filters.customer_phone?.trim()) params.customer_phone = filters.customer_phone.trim();
    if (filters.order_type?.length) params.order_type = normalizeOrderTypeFilterValues(filters.order_type).join(',');
    if (filters.profit_manager_id) params.profit_manager_id = filters.profit_manager_id;
    if (filters.shipping_address?.trim()) params.shipping_address = filters.shipping_address.trim();
    if (filters.created_at_from) params.created_at_from = filters.created_at_from;
    if (filters.created_at_to) params.created_at_to = filters.created_at_to;
    if (filters.shipping_carrier_code) params.shipping_carrier_code = filters.shipping_carrier_code;
    if (filters.export_slip_state) params.export_slip_state = filters.export_slip_state;
    if (filters.return_slip_state) params.return_slip_state = filters.return_slip_state;
    if (filters.shipping_dispatched_from) params.shipping_dispatched_from = filters.shipping_dispatched_from;
    if (filters.shipping_dispatched_to) params.shipping_dispatched_to = filters.shipping_dispatched_to;
    const inventoryProductIds = parseOrderIdList(filters.inventory_product_ids);
    const inventoryStockScope = normalizeInventoryOrderScope(filters.inventory_stock_scope);
    if (inventoryProductIds.length) params.inventory_product_ids = inventoryProductIds.join(',');
    if (inventoryStockScope) params.inventory_stock_scope = inventoryStockScope;

    if (filters.attributes) {
        Object.entries(filters.attributes).forEach(([id, value]) => {
            if (value && (Array.isArray(value) ? value.length > 0 : value !== '')) {
                params[`attr_order_${id}`] = Array.isArray(value) ? value.join(',') : value;
            }
        });
    }

    return params;
};

const ORDER_CLEAR_SEARCH_CACHE_LIMIT = 12;

const cloneOrderListResponseForCache = (payload) => {
    if (!payload || typeof payload !== 'object') {
        return null;
    }

    try {
        return JSON.parse(JSON.stringify(payload));
    } catch (error) {
        console.warn('Cannot clone order list cache payload.', error);
        return null;
    }
};

const buildOrderClearSearchCacheKey = (accountId, params = {}) => {
    const normalizedParams = Object.keys(params)
        .sort()
        .reduce((result, key) => {
            const value = params[key];
            result[key] = Array.isArray(value) ? [...value] : value;
            return result;
        }, {});

    return `${accountId || 'default'}:${JSON.stringify(normalizedParams)}`;
};

const isOrderClearSearchCacheableParams = (params = {}) => (
    Number(params.page || 1) === 1
    && !params.search
    && !params.search_scope
    && !params.search_terms
);

const getCancelDispatchEligibility = (order) => {
    if (!order) {
        return {
            eligible: false,
            reason: 'Không tìm thấy đơn hàng trong danh sách hiện tại.',
        };
    }

    if (String(order.order_kind || MAIN_ORDER_KIND) !== MAIN_ORDER_KIND) {
        return {
            eligible: false,
            reason: 'Chỉ hỗ trợ hủy gửi vận chuyển cho đơn hàng chính.',
        };
    }

    if (order.type === 'inventory_export') {
        return {
            eligible: false,
            reason: 'Phiếu xuất nội bộ không thuộc luồng gửi vận chuyển để rollback.',
        };
    }

    if (CANCEL_DISPATCH_BLOCKED_ORDER_STATUSES.has(String(order.status || ''))) {
        return {
            eligible: false,
            reason: 'Đơn đang ở trạng thái không hợp lệ để rollback gửi vận chuyển.',
        };
    }

    const activeShipment = order.active_shipment || null;
    if (activeShipment) {
        const shipmentStatus = String(activeShipment.shipment_status || '');
        if (!CANCEL_DISPATCH_ALLOWED_SHIPMENT_STATUSES.has(shipmentStatus)) {
            return {
                eligible: false,
                reason: `Vận đơn đang ở trạng thái "${CANCEL_DISPATCH_STATUS_LABELS[shipmentStatus] || shipmentStatus || 'không xác định'}" nên chưa thể hủy gửi.`,
            };
        }

        return { eligible: true, reason: '' };
    }

    if (hasLegacyQuickDispatchMarker(order)) {
        return { eligible: true, reason: '' };
    }

    return {
        eligible: false,
        reason: 'Đơn này chưa được gửi sang đơn vị vận chuyển.',
    };
};

const LIST_VIEW_META = {
    main: {
        listTitle: 'Quản lý đơn hàng',
        emptyTitle: 'Không tìm thấy đơn hàng nào',
        emptyDescription: 'Thử thay đổi bộ lọc hoặc từ khóa tìm kiếm',
        selectedLabel: 'đơn hàng',
        createTitle: 'Tạo đơn hàng mới',
    },
    draft: {
        listTitle: 'Đơn nháp',
        emptyTitle: 'Chưa có đơn nháp',
        emptyDescription: 'Các đơn đã chuyển sang đơn nháp sẽ hiển thị tại đây',
        selectedLabel: 'đơn nháp',
        createTitle: 'Tạo đơn nháp',
    },
    trash: {
        listTitle: 'Thùng rác đơn hàng',
        emptyTitle: 'Thùng rác đang trống',
        emptyDescription: 'Các đơn đã chuyển vào thùng rác sẽ hiển thị tại đây',
        selectedLabel: 'đơn trong thùng rác',
        createTitle: 'Tạo đơn hàng mới',
    },
    [RETURN_FOLLOWUP_VIEW]: {
        listTitle: 'Rà soát đơn treo hoàn',
        emptyTitle: 'Chưa có đơn treo cần rà soát',
        emptyDescription: 'Các đơn treo hoàn 10 ngày trở lên sẽ hiển thị tại đây',
        selectedLabel: 'đơn treo',
        createTitle: 'Tạo đơn hàng mới',
    },
    [RETURN_WORKBENCH_VIEW]: {
        listTitle: 'Mục tạm hoàn',
        emptyTitle: 'Mục tạm hoàn đang trống',
        emptyDescription: 'Các đơn bạn gom để xử lý hoàn nhanh sẽ nằm tại đây. Tạo phiếu hoàn xong hệ thống sẽ tự dọn khỏi mục tạm.',
        selectedLabel: 'đơn trong mục tạm',
        createTitle: 'Tạo đơn hàng mới',
    },
};

const inventorySlipToneClasses = {
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-700',
    slate: 'border-primary/15 bg-primary/[0.04] text-primary/70',
};

const inventorySlipChipClasses = {
    export: 'border-cyan-200 bg-cyan-50 text-cyan-700',
    return: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    damaged: 'border-rose-200 bg-rose-50 text-rose-700',
};

const getAlertSignature = (alert) => `${alert.id}:${alert.shipping_issue_code || alert.active_shipment?.problem_code || 'issue'}`;

const playShippingNotificationSound = (settings) => {
    if (!settings?.enabled) return;
    if (!settings.useDefaultSound && settings.customAudioDataUrl) {
        const audio = new Audio(settings.customAudioDataUrl);
        audio.play().catch(() => {});
        return;
    }
    beep();
};

const getOrderCustomerPhoneTextClass = (order) => {
    if (order?.has_duplicate_phone_with_matching_product || order?.duplicate_phone_color === 'blue') {
        return 'text-blue-700';
    }

    if (order?.has_duplicate_phone || order?.duplicate_phone_color === 'red') {
        return 'text-red-600';
    }

    return 'text-[#111]';
};

const ShippingAlertsPopover = ({ alerts, unreadCount, onClose, onOpenOrder, onMarkAllSeen }) => (
    <div className="absolute top-full left-0 mt-2 w-[360px] rounded-sm border border-primary/15 bg-white shadow-2xl z-[70] overflow-hidden">
        <div className="px-4 py-3 border-b border-primary/10 flex items-center justify-between gap-3">
            <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-primary/40">Cảnh báo vận chuyển</p>
                <p className="text-[13px] font-bold text-primary mt-1">{unreadCount} đơn đang cần xử lý</p>
            </div>
            <div className="flex items-center gap-2">
                <button type="button" onClick={onMarkAllSeen} className="text-[11px] font-black uppercase tracking-wide text-primary hover:text-primary/70">
                    Đã xem
                </button>
                <button type="button" onClick={onClose} className="text-primary/30 hover:text-primary">
                    <span className="material-symbols-outlined text-[18px]">close</span>
                </button>
            </div>
        </div>
        <div className="max-h-[420px] overflow-y-auto custom-scrollbar">
            {alerts.length === 0 ? (
                <div className="px-4 py-10 text-center text-[13px] font-bold text-primary/40">Chưa có cảnh báo vận chuyển.</div>
            ) : (
                alerts.map((alert) => (
                    <button
                        key={getAlertSignature(alert)}
                        type="button"
                        onClick={() => onOpenOrder(alert)}
                        className="w-full text-left px-4 py-3 border-b border-primary/10 hover:bg-primary/[0.03] transition-all"
                    >
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                    <span className="inline-flex w-2.5 h-2.5 rounded-full bg-brick shrink-0 mt-1"></span>
                                    <p className="text-[13px] font-black text-primary truncate">{alert.order_number}</p>
                                </div>
                                <p className="text-[12px] font-bold text-primary/70 mt-1 truncate">{alert.customer_name || 'Khách hàng chưa rõ'}</p>
                                <p className="text-[12px] text-brick font-semibold mt-1 line-clamp-2">{alert.shipping_issue_message || alert.active_shipment?.problem_message || 'Đơn đang có vấn đề vận chuyển cần kiểm tra.'}</p>
                                <p className="text-[11px] text-primary/40 mt-2 truncate">
                                    {alert.shipping_tracking_code || alert.active_shipment?.carrier_tracking_code || 'Chưa có mã vận đơn'}
                                </p>
                            </div>
                            <div className="text-right shrink-0">
                                <p className="text-[11px] font-bold text-primary/40">{formatDateTime(alert.shipping_issue_detected_at || alert.active_shipment?.problem_detected_at)}</p>
                                <span className="inline-flex mt-2 px-2 py-1 rounded-full bg-brick/10 text-brick text-[10px] font-black uppercase tracking-wide">Có vấn đề</span>
                            </div>
                        </div>
                    </button>
                ))
            )}
        </div>
    </div>
);

const ImportCostRefreshModal = ({
    open,
    submitting,
    scope,
    dateFrom,
    dateTo,
    onScopeChange,
    onDateChange,
    onClose,
    onSubmit,
}) => {
    if (!open) return null;

    const isDateRangeScope = scope === IMPORT_COST_REFRESH_SCOPE_RANGE;
    const canSubmit = !submitting && (!isDateRangeScope || Boolean(dateFrom || dateTo));

    return createPortal(
        <div className="fixed inset-0 z-[125] flex items-start justify-center overflow-y-auto p-4 sm:items-center sm:p-6">
            <div className="absolute inset-0 bg-primary/40 backdrop-blur-[2px]" onClick={submitting ? undefined : onClose} />
            <div className="relative my-4 flex max-h-[calc(100vh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-sm border border-primary/10 bg-white shadow-2xl">
                <div className="flex items-center justify-between gap-4 border-b border-primary/10 bg-primary/[0.02] px-6 py-4">
                    <div className="flex items-center gap-4">
                        <div className="flex h-11 w-11 items-center justify-center rounded-sm border border-primary/10 bg-primary/5">
                            <span className="material-symbols-outlined text-[22px] text-primary">price_change</span>
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-primary/40">Cập nhật giá nhập</p>
                            <h3 className="mt-1 text-[18px] font-black text-primary">Đồng bộ giá nhập từ bảng sản phẩm sang đơn hàng</h3>
                        </div>
                    </div>
                    <button type="button" onClick={submitting ? undefined : onClose} className="text-primary/30 hover:text-primary">
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>

                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
                    <div className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] font-semibold text-amber-900">
                        Hệ thống sẽ lấy giá nhập hiện tại của sản phẩm, cập nhật lại từng dòng hàng trong đơn chính, rồi tính lại giá vốn và lãi lỗ báo cáo.
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <button
                            type="button"
                            onClick={() => onScopeChange(IMPORT_COST_REFRESH_SCOPE_RANGE)}
                            className={`rounded-sm border px-4 py-4 text-left transition-all ${
                                isDateRangeScope ? 'border-primary bg-primary/[0.04] shadow-sm' : 'border-primary/10 hover:border-primary/30'
                            }`}
                        >
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <div className="text-[13px] font-black text-primary">Theo khoảng ngày</div>
                                    <div className="mt-1 text-[12px] text-primary/50">Chỉ cập nhật các đơn trong mốc ngày bạn chọn.</div>
                                </div>
                                <span className="material-symbols-outlined text-primary">{isDateRangeScope ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                            </div>
                        </button>
                        <button
                            type="button"
                            onClick={() => onScopeChange(IMPORT_COST_REFRESH_SCOPE_ALL)}
                            className={`rounded-sm border px-4 py-4 text-left transition-all ${
                                !isDateRangeScope ? 'border-primary bg-primary/[0.04] shadow-sm' : 'border-primary/10 hover:border-primary/30'
                            }`}
                        >
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <div className="text-[13px] font-black text-primary">Từ đầu tới cuối</div>
                                    <div className="mt-1 text-[12px] text-primary/50">Cập nhật toàn bộ lịch sử đơn chính hiện có.</div>
                                </div>
                                <span className="material-symbols-outlined text-primary">{!isDateRangeScope ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                            </div>
                        </button>
                    </div>

                    <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${isDateRangeScope ? '' : 'opacity-60'}`}>
                        <div>
                            <label className="mb-2 block text-[11px] font-black uppercase tracking-[0.16em] text-primary/50">Từ ngày</label>
                            <input
                                type="date"
                                value={dateFrom}
                                disabled={!isDateRangeScope || submitting}
                                onChange={(event) => onDateChange('date_from', event.target.value)}
                                className="h-11 w-full rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
                            />
                        </div>
                        <div>
                            <label className="mb-2 block text-[11px] font-black uppercase tracking-[0.16em] text-primary/50">Đến ngày</label>
                            <input
                                type="date"
                                value={dateTo}
                                disabled={!isDateRangeScope || submitting}
                                onChange={(event) => onDateChange('date_to', event.target.value)}
                                className="h-11 w-full rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
                            />
                        </div>
                    </div>

                    {isDateRangeScope && (
                        <div className="rounded-sm border border-primary/10 bg-[#fcfcfa] px-4 py-3 text-[12px] font-semibold text-primary/55">
                            Có thể nhập một đầu mốc hoặc cả hai đầu mốc. Nếu danh sách đơn đang lọc sẵn theo ngày, popup này sẽ lấy mốc đó làm mặc định.
                        </div>
                    )}
                </div>

                <div className="flex shrink-0 items-center justify-end gap-3 border-t border-primary/10 bg-white px-6 py-4">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={submitting}
                        className="h-10 rounded-sm border border-primary/20 px-4 text-[12px] font-black uppercase tracking-wide text-primary hover:bg-primary/5 disabled:opacity-50"
                    >
                        Đóng
                    </button>
                    <button
                        type="button"
                        onClick={onSubmit}
                        disabled={!canSubmit}
                        className="h-10 rounded-sm bg-primary px-5 text-[12px] font-black uppercase tracking-wide text-white hover:bg-primary/90 disabled:opacity-50"
                    >
                        {submitting ? 'Đang cập nhật...' : 'Cập nhật giá nhập'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

const ImportCostRefreshProductModal = ({
    open,
    submitting,
    scope,
    dateFrom,
    dateTo,
    productScope,
    selectedProducts,
    onScopeChange,
    onDateChange,
    onProductScopeChange,
    onSelectedProductsChange,
    onClose,
    onSubmit,
}) => {
    const [productSearchTerm, setProductSearchTerm] = useState('');
    const [productSearchLoading, setProductSearchLoading] = useState(false);
    const [productSearchResults, setProductSearchResults] = useState([]);

    const normalizedSelectedProducts = Array.isArray(selectedProducts) ? selectedProducts : [];
    const isDateRangeScope = scope === IMPORT_COST_REFRESH_SCOPE_RANGE;
    const isSelectedProductScope = productScope === IMPORT_COST_REFRESH_PRODUCT_SCOPE_SELECTED;
    const selectedProductIds = useMemo(() => new Set(
        normalizedSelectedProducts
            .map((product) => Number(product?.target_product_id ?? product?.id ?? 0))
            .filter((productId) => Number.isFinite(productId) && productId > 0)
    ), [normalizedSelectedProducts]);
    const canSubmit = !submitting
        && (!isDateRangeScope || Boolean(dateFrom || dateTo))
        && (!isSelectedProductScope || selectedProductIds.size > 0);

    useEffect(() => {
        if (open) {
            return;
        }

        setProductSearchTerm('');
        setProductSearchLoading(false);
        setProductSearchResults([]);
    }, [open]);

    useEffect(() => {
        if (!open || !isSelectedProductScope) {
            setProductSearchLoading(false);
            setProductSearchResults([]);
            return undefined;
        }

        const controller = new AbortController();
        let cancelled = false;
        const timerId = window.setTimeout(() => {
            setProductSearchLoading(true);

            productApi.getAll({
                picker: 1,
                per_page: 20,
                search: productSearchTerm.trim() || undefined,
            }, controller.signal)
                .then((response) => {
                    if (cancelled) return;

                    setProductSearchResults(buildImportCostRefreshProductEntries(response?.data?.data || []));
                })
                .catch((error) => {
                    if (cancelled || error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError') {
                        return;
                    }

                    console.error('Error fetching products for import cost refresh', error);
                    setProductSearchResults([]);
                })
                .finally(() => {
                    if (!cancelled) {
                        setProductSearchLoading(false);
                    }
                });
        }, productSearchTerm.trim() ? 250 : 0);

        return () => {
            cancelled = true;
            window.clearTimeout(timerId);
            controller.abort();
        };
    }, [isSelectedProductScope, open, productSearchTerm]);

    const handleToggleSelectedProduct = useCallback((product) => {
        const productId = Number(product?.target_product_id ?? product?.id ?? 0);
        if (!Number.isFinite(productId) || productId <= 0) {
            return;
        }

        const isSelected = normalizedSelectedProducts.some(
            (entry) => Number(entry?.target_product_id ?? entry?.id ?? 0) === productId
        );

        if (isSelected) {
            onSelectedProductsChange(
                normalizedSelectedProducts.filter(
                    (entry) => Number(entry?.target_product_id ?? entry?.id ?? 0) !== productId
                )
            );
            return;
        }

        onSelectedProductsChange([
            ...normalizedSelectedProducts,
            {
                ...product,
                target_product_id: productId,
            },
        ]);
    }, [normalizedSelectedProducts, onSelectedProductsChange]);

    const handleRemoveSelectedProduct = useCallback((productId) => {
        onSelectedProductsChange(
            normalizedSelectedProducts.filter(
                (entry) => Number(entry?.target_product_id ?? entry?.id ?? 0) !== Number(productId)
            )
        );
    }, [normalizedSelectedProducts, onSelectedProductsChange]);

    const buildProductMeta = useCallback((product) => {
        const metaParts = [];

        const productSku = String(product?.display_sku ?? '').trim();
        if (productSku) {
            metaParts.push(productSku);
        }

        if (product?.entry_kind === 'variation' && product?.parent_product_name) {
            metaParts.push(`Biến thể của ${product.parent_product_name}`);
        } else if (Number(product?.variation_count) > 0) {
            metaParts.push(`${formatNumber(product.variation_count)} biến thể`);
        }

        return metaParts.join(' • ');
    }, []);

    if (!open) return null;

    return createPortal(
        <div className="fixed inset-0 z-[125] flex items-start justify-center overflow-y-auto p-4 sm:items-center sm:p-6">
            <div className="absolute inset-0 bg-primary/40 backdrop-blur-[2px]" onClick={submitting ? undefined : onClose} />
            <div className="relative flex max-h-[calc(100vh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-sm border border-primary/10 bg-white shadow-2xl">
                <div className="flex items-center justify-between gap-4 border-b border-primary/10 bg-primary/[0.02] px-6 py-4">
                    <div className="flex items-center gap-4">
                        <div className="flex h-11 w-11 items-center justify-center rounded-sm border border-primary/10 bg-primary/5">
                            <span className="material-symbols-outlined text-[22px] text-primary">price_change</span>
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-primary/40">Cập nhật giá nhập</p>
                            <h3 className="mt-1 text-[18px] font-black text-primary">Đồng bộ giá nhập từ bảng sản phẩm sang đơn hàng</h3>
                        </div>
                    </div>
                    <button type="button" onClick={submitting ? undefined : onClose} className="text-primary/30 hover:text-primary">
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>

                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
                    <div className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] font-semibold text-amber-900">
                        Hệ thống sẽ lấy giá nhập hiện tại của sản phẩm, cập nhật lại từng dòng hàng trong đơn chính, rồi tính lại giá vốn và lãi lỗ báo cáo.
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <button
                            type="button"
                            onClick={() => onScopeChange(IMPORT_COST_REFRESH_SCOPE_RANGE)}
                            className={`rounded-sm border px-4 py-4 text-left transition-all ${
                                isDateRangeScope ? 'border-primary bg-primary/[0.04] shadow-sm' : 'border-primary/10 hover:border-primary/30'
                            }`}
                        >
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <div className="text-[13px] font-black text-primary">Theo khoảng ngày</div>
                                    <div className="mt-1 text-[12px] text-primary/50">Chỉ cập nhật các đơn trong mốc ngày bạn chọn.</div>
                                </div>
                                <span className="material-symbols-outlined text-primary">{isDateRangeScope ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                            </div>
                        </button>
                        <button
                            type="button"
                            onClick={() => onScopeChange(IMPORT_COST_REFRESH_SCOPE_ALL)}
                            className={`rounded-sm border px-4 py-4 text-left transition-all ${
                                !isDateRangeScope ? 'border-primary bg-primary/[0.04] shadow-sm' : 'border-primary/10 hover:border-primary/30'
                            }`}
                        >
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <div className="text-[13px] font-black text-primary">Từ đầu tới cuối</div>
                                    <div className="mt-1 text-[12px] text-primary/50">Cập nhật toàn bộ lịch sử đơn chính hiện có.</div>
                                </div>
                                <span className="material-symbols-outlined text-primary">{!isDateRangeScope ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                            </div>
                        </button>
                    </div>

                    <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${isDateRangeScope ? '' : 'opacity-60'}`}>
                        <div>
                            <label className="mb-2 block text-[11px] font-black uppercase tracking-[0.16em] text-primary/50">Từ ngày</label>
                            <input
                                type="date"
                                value={dateFrom}
                                disabled={!isDateRangeScope || submitting}
                                onChange={(event) => onDateChange('date_from', event.target.value)}
                                className="h-11 w-full rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
                            />
                        </div>
                        <div>
                            <label className="mb-2 block text-[11px] font-black uppercase tracking-[0.16em] text-primary/50">Đến ngày</label>
                            <input
                                type="date"
                                value={dateTo}
                                disabled={!isDateRangeScope || submitting}
                                onChange={(event) => onDateChange('date_to', event.target.value)}
                                className="h-11 w-full rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
                            />
                        </div>
                    </div>

                    {isDateRangeScope && (
                        <div className="rounded-sm border border-primary/10 bg-[#fcfcfa] px-4 py-3 text-[12px] font-semibold text-primary/55">
                            Có thể nhập một đầu mốc hoặc cả hai đầu mốc. Nếu danh sách đơn đang lọc sẵn theo ngày, popup này sẽ lấy mốc đó làm mặc định.
                        </div>
                    )}

                    <div className="space-y-4 border-t border-primary/10 pt-5">
                        <div>
                            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50">Phạm vi sản phẩm</p>
                            <p className="mt-1 text-[12px] font-semibold text-primary/55">Có thể cập nhật tất cả sản phẩm hoặc chỉ những sản phẩm bạn chọn.</p>
                        </div>

                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            <button
                                type="button"
                                onClick={() => onProductScopeChange(IMPORT_COST_REFRESH_PRODUCT_SCOPE_ALL)}
                                className={`rounded-sm border px-4 py-4 text-left transition-all ${
                                    !isSelectedProductScope ? 'border-primary bg-primary/[0.04] shadow-sm' : 'border-primary/10 hover:border-primary/30'
                                }`}
                            >
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <div className="text-[13px] font-black text-primary">Tất cả sản phẩm</div>
                                        <div className="mt-1 text-[12px] text-primary/50">Cập nhật các dòng hàng khớp phạm vi ngày bạn đã chọn.</div>
                                    </div>
                                    <span className="material-symbols-outlined text-primary">{!isSelectedProductScope ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                                </div>
                            </button>
                            <button
                                type="button"
                                onClick={() => onProductScopeChange(IMPORT_COST_REFRESH_PRODUCT_SCOPE_SELECTED)}
                                className={`rounded-sm border px-4 py-4 text-left transition-all ${
                                    isSelectedProductScope ? 'border-primary bg-primary/[0.04] shadow-sm' : 'border-primary/10 hover:border-primary/30'
                                }`}
                            >
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <div className="text-[13px] font-black text-primary">Chọn sản phẩm</div>
                                        <div className="mt-1 text-[12px] text-primary/50">Chọn 1, nhiều sản phẩm, hoặc một nhóm sản phẩm cần đồng bộ.</div>
                                    </div>
                                    <span className="material-symbols-outlined text-primary">{isSelectedProductScope ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                                </div>
                            </button>
                        </div>

                        {isSelectedProductScope && (
                            <div className="space-y-4 rounded-sm border border-primary/10 bg-[#fcfcfa] p-4">
                                <div className="flex flex-col gap-3 md:flex-row md:items-center">
                                    <div className="relative flex-1">
                                        <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-primary/25">search</span>
                                        <input
                                            type="text"
                                            value={productSearchTerm}
                                            disabled={submitting}
                                            onChange={(event) => setProductSearchTerm(event.target.value)}
                                            placeholder="Tìm theo mã hoặc tên sản phẩm..."
                                            className="h-11 w-full rounded-sm border border-primary/20 bg-white pl-10 pr-3 text-[13px] font-bold text-primary focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
                                        />
                                    </div>
                                    <div className="rounded-sm border border-primary/10 bg-white px-3 py-2 text-[11px] font-black uppercase tracking-[0.14em] text-primary/55">
                                        Đã chọn {formatNumber(selectedProductIds.size)} sản phẩm
                                    </div>
                                </div>

                                <div className="rounded-sm border border-primary/10 bg-white">
                                    <div className="border-b border-primary/10 px-4 py-3 text-[11px] font-black uppercase tracking-[0.16em] text-primary/45">
                                        Danh sách sản phẩm sẽ cập nhật
                                    </div>
                                    {selectedProductIds.size === 0 ? (
                                        <div className="px-4 py-3 text-[12px] font-semibold text-primary/45">
                                            Chưa chọn sản phẩm nào. Có thể chọn 1 sản phẩm, nhiều sản phẩm, hoặc thêm dần từ kết quả bên dưới.
                                        </div>
                                    ) : (
                                        <div className="flex max-h-[128px] flex-wrap gap-2 overflow-y-auto custom-scrollbar px-4 py-4">
                                            {normalizedSelectedProducts.map((product) => {
                                                const productId = Number(product?.target_product_id ?? product?.id ?? 0);
                                                const productMeta = buildProductMeta(product);

                                                return (
                                                    <div
                                                        key={productId}
                                                        className="inline-flex max-w-full items-center gap-2 rounded-sm border border-primary/15 bg-primary/[0.04] px-3 py-2"
                                                    >
                                                        <div className="min-w-0">
                                                            <div className="truncate text-[12px] font-black text-primary">{product?.display_name}</div>
                                                            {productMeta && (
                                                                <div className="truncate text-[11px] font-semibold text-primary/45">{productMeta}</div>
                                                            )}
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveSelectedProduct(productId)}
                                                            disabled={submitting}
                                                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm text-primary/35 transition-all hover:bg-white hover:text-primary disabled:cursor-not-allowed"
                                                        >
                                                            <span className="material-symbols-outlined text-[18px]">close</span>
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                <div className="rounded-sm border border-primary/10 bg-white">
                                    <div className="border-b border-primary/10 px-4 py-3 text-[11px] font-black uppercase tracking-[0.16em] text-primary/45">
                                        Kết quả tìm kiếm
                                    </div>
                                    <div className="max-h-[220px] overflow-y-auto custom-scrollbar">
                                        {productSearchLoading ? (
                                            <div className="flex items-center justify-center px-4 py-10">
                                                <div className="h-8 w-8 animate-refresh-spin rounded-full border-4 border-primary/10 border-t-primary" />
                                            </div>
                                        ) : productSearchResults.length === 0 ? (
                                            <div className="px-4 py-8 text-center text-[12px] font-semibold text-primary/45">
                                                Không có sản phẩm khớp từ khóa tìm kiếm hiện tại.
                                            </div>
                                        ) : (
                                            productSearchResults.map((product) => {
                                                const productId = Number(product?.target_product_id ?? product?.id ?? 0);
                                                const isSelected = selectedProductIds.has(productId);
                                                const productMeta = buildProductMeta(product);

                                                return (
                                                    <button
                                                        key={productId}
                                                        type="button"
                                                        onClick={() => handleToggleSelectedProduct(product)}
                                                        disabled={submitting}
                                                        className={`flex w-full items-start justify-between gap-3 border-b border-primary/5 px-4 py-3 text-left transition-all last:border-b-0 ${
                                                            isSelected ? 'bg-primary/[0.05]' : 'hover:bg-primary/[0.03]'
                                                        }`}
                                                    >
                                                        <div className="min-w-0">
                                                            <div className="truncate text-[13px] font-black text-primary">{product?.display_name}</div>
                                                            {productMeta && (
                                                                <div className="mt-1 truncate text-[11px] font-semibold text-primary/45">{productMeta}</div>
                                                            )}
                                                        </div>
                                                        <div className="shrink-0 text-right">
                                                            <div className="text-[11px] font-black text-primary/55">{formatMoney(product?.cost_price || 0)}</div>
                                                            <div className={`mt-2 inline-flex items-center rounded-full px-2 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${
                                                                isSelected ? 'bg-primary text-white' : 'bg-primary/[0.06] text-primary/55'
                                                            }`}>
                                                                {isSelected ? 'Đã chọn' : 'Chọn'}
                                                            </div>
                                                        </div>
                                                    </button>
                                                );
                                            })
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="flex shrink-0 items-center justify-end gap-3 border-t border-primary/10 bg-white px-6 py-4">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={submitting}
                        className="h-10 rounded-sm border border-primary/20 px-4 text-[12px] font-black uppercase tracking-wide text-primary hover:bg-primary/5 disabled:opacity-50"
                    >
                        Đóng
                    </button>
                    <button
                        type="button"
                        onClick={onSubmit}
                        disabled={!canSubmit}
                        className="h-10 rounded-sm bg-primary px-5 text-[12px] font-black uppercase tracking-wide text-white hover:bg-primary/90 disabled:opacity-50"
                    >
                        {submitting ? 'Đang cập nhật...' : 'Cập nhật giá nhập'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

const ShippingDispatchModal = ({
    open,
    carriers,
    warehouses,
    carrierCode,
    onCarrierChange,
    warehouseId,
    onWarehouseChange,
    preview,
    loadingPreview,
    submitting,
    onClose,
    onSubmit,
}) => {
    if (!open) return null;

    return createPortal(
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-6">
            <div className="absolute inset-0 bg-primary/40 backdrop-blur-[2px]" onClick={onClose} />
            <div className="relative w-full max-w-4xl rounded-sm bg-white shadow-2xl border border-primary/10 overflow-hidden">
                <div className="px-6 py-4 border-b border-primary/10 flex items-center justify-between gap-4 bg-primary/[0.02]">
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-primary/40">Gửi đơn vị vận chuyển</p>
                        <h3 className="text-[18px] font-black text-primary mt-1">Chọn hãng và gửi hàng loạt</h3>
                    </div>
                    <button type="button" onClick={onClose} className="text-primary/30 hover:text-primary">
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>
                <div className="p-6 space-y-5">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div>
                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Đơn vị vận chuyển</label>
                            <div className="grid grid-cols-1 gap-3">
                                {carriers.map((carrier) => (
                                    <button
                                        key={carrier.carrier_code}
                                        type="button"
                                        onClick={() => onCarrierChange(carrier.carrier_code)}
                                        className={`rounded-sm border px-4 py-3 text-left transition-all ${
                                            carrierCode === carrier.carrier_code ? 'border-primary bg-primary/[0.04] shadow-sm' : 'border-primary/10 hover:border-primary/30'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-3">
                                            <div>
                                                <p className="text-[13px] font-black text-primary">{carrier.carrier_name}</p>
                                                <p className="text-[11px] text-primary/40 mt-1">{carrier.webhook_url || 'Đã kết nối API'}</p>
                                            </div>
                                            {carrier.default_warehouse_name && (
                                                <span className="px-2 py-1 rounded-full bg-primary/[0.06] text-primary text-[10px] font-black">
                                                    {carrier.default_warehouse_name}
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div>
                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Kho gửi hàng</label>
                            <select
                                value={warehouseId || ''}
                                onChange={(e) => onWarehouseChange(e.target.value)}
                                className="w-full h-11 rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:outline-none focus:border-primary"
                            >
                                <option value="">Dùng kho mặc định đã cấu hình</option>
                                {warehouses.map((warehouse) => (
                                    <option key={warehouse.id} value={warehouse.id}>
                                        {warehouse.name}{warehouse.is_active ? '' : ' (Tạm ngưng)'}
                                    </option>
                                ))}
                            </select>
                            <div className="mt-3 rounded-sm border border-primary/10 bg-white px-4 py-3 min-h-[92px]">
                                {preview?.warehouse ? (
                                    <>
                                        <p className="text-[13px] font-black text-primary">{preview.warehouse.name}</p>
                                        <p className="text-[12px] text-primary/60 mt-1">
                                            {preview.warehouse.contact_name || 'Chưa có người phụ trách'}{preview.warehouse.phone ? ` - ${preview.warehouse.phone}` : ''}
                                        </p>
                                        <p className="text-[12px] text-primary/50 mt-1">
                                            {preview.warehouse.address || 'Chưa có địa chỉ'}{preview.warehouse.address ? ' - ' : ''}{[preview.warehouse.ward_name, preview.warehouse.district_name, preview.warehouse.province_name].filter(Boolean).join(', ')}
                                        </p>
                                    </>
                                ) : (
                                    <p className="text-[12px] text-primary/45 font-bold">Chưa chọn kho override. Hệ thống sẽ dùng kho mặc định của đơn vị vận chuyển nếu đã cấu hình.</p>
                                )}
                            </div>
                        </div>
                    </div>
                    <div className="rounded-sm border border-primary/10 bg-[#fcfcfa] p-4">
                        {loadingPreview ? (
                            <div className="py-10 flex items-center justify-center">
                                <div className="w-8 h-8 border-4 border-primary/10 border-t-primary rounded-full animate-refresh-spin"></div>
                            </div>
                        ) : preview ? (
                            <div className="space-y-4">
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                    <div className="rounded-sm border border-green-200 bg-green-50 px-4 py-3">
                                        <p className="text-[10px] font-black uppercase tracking-[0.16em] text-green-700/60">Có thể gửi</p>
                                        <p className="text-[20px] font-black text-green-700 mt-1">{preview.valid_count || 0}</p>
                                    </div>
                                    <div className="rounded-sm border border-red-200 bg-red-50 px-4 py-3">
                                        <p className="text-[10px] font-black uppercase tracking-[0.16em] text-red-700/60">Lỗi dữ liệu</p>
                                        <p className="text-[20px] font-black text-red-700 mt-1">{preview.invalid_count || 0}</p>
                                    </div>
                                    <div className="rounded-sm border border-primary/10 bg-white px-4 py-3">
                                        <p className="text-[10px] font-black uppercase tracking-[0.16em] text-primary/40">Phí dự kiến</p>
                                        <p className="text-[20px] font-black text-primary mt-1">{formatMoney(preview.estimated_shipping_fee || 0)}</p>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                    <div className="rounded-sm border border-primary/10 bg-white">
                                        <div className="px-4 py-3 border-b border-primary/10">
                                            <p className="text-[12px] font-black text-primary uppercase tracking-wide">Đơn hợp lệ</p>
                                        </div>
                                        <div className="max-h-56 overflow-y-auto custom-scrollbar divide-y divide-primary/10">
                                            {(preview.valid_orders || []).length === 0 ? (
                                                <div className="px-4 py-6 text-[13px] text-primary/40">Không có đơn hợp lệ.</div>
                                            ) : (
                                                (preview.valid_orders || []).map((item) => (
                                                    <div key={item.id} className="px-4 py-3">
                                                        <p className="text-[13px] font-black text-primary">{item.order_number}</p>
                                                        <p className="text-[12px] text-primary/50 mt-1">{item.customer_name}</p>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </div>
                                    <div className="rounded-sm border border-primary/10 bg-white">
                                        <div className="px-4 py-3 border-b border-primary/10">
                                            <p className="text-[12px] font-black text-primary uppercase tracking-wide">Đơn chưa thể gửi</p>
                                        </div>
                                        <div className="max-h-56 overflow-y-auto custom-scrollbar divide-y divide-primary/10">
                                            {(preview.invalid_orders || []).length === 0 ? (
                                                <div className="px-4 py-6 text-[13px] text-primary/40">Tất cả đơn đã sẵn sàng.</div>
                                            ) : (
                                                (preview.invalid_orders || []).map((item) => (
                                                    <div key={item.id} className="px-4 py-3">
                                                        <p className="text-[13px] font-black text-primary">{item.order_number}</p>
                                                        <p className="text-[12px] text-brick mt-1">{item.reason}</p>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="py-10 text-center text-[13px] font-bold text-primary/40">Đang chuẩn bị danh sách đơn gửi vận chuyển...</div>
                        )}
                    </div>
                </div>
                <div className="px-6 py-4 border-t border-primary/10 bg-white flex items-center justify-end gap-3">
                    <button type="button" onClick={onClose} className="h-10 px-4 rounded-sm border border-primary/20 text-primary text-[12px] font-black uppercase tracking-wide hover:bg-primary/5">
                        Đóng
                    </button>
                    <button
                        type="button"
                        onClick={onSubmit}
                        disabled={submitting || loadingPreview || !preview || !(preview.valid_count > 0)}
                        className="h-10 px-5 rounded-sm bg-primary text-white text-[12px] font-black uppercase tracking-wide hover:bg-primary/90 disabled:opacity-50"
                    >
                        {submitting ? 'Đang gửi...' : 'Gửi sang đơn vị vận chuyển'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

const QuickShipmentModal = ({
    open,
    rows,
    blockedOrders,
    carrierOptions,
    submitting,
    onFieldChange,
    onClose,
    onSubmit,
}) => {
    if (!open) return null;

    const editableRows = rows.filter((row) => !row.locked);
    const hasInvalidRow = editableRows.some((row) => !isQuickDispatchRowValid(row));

    return createPortal(
        <div className="fixed inset-0 z-[130] flex items-center justify-center p-6">
            <div className="absolute inset-0 bg-primary/40 backdrop-blur-[2px]" onClick={onClose} />
            <div className="relative w-full max-w-5xl rounded-sm bg-white shadow-2xl border border-primary/10 overflow-hidden">
                <div className="px-6 py-4 border-b border-primary/10 flex items-center justify-between gap-4 bg-primary/[0.02]">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 rounded-sm bg-primary/5 border border-primary/10 flex items-center justify-center">
                            <span className="material-symbols-outlined text-primary text-[22px]">flash_on</span>
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-primary/40">Gửi vận chuyển nhanh</p>
                            <h3 className="text-[18px] font-black text-primary mt-1">Nhập tay thông tin gửi hàng, không gọi API</h3>
                        </div>
                    </div>
                    <button type="button" onClick={onClose} className="text-primary/30 hover:text-primary">
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>

                <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto custom-scrollbar">
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="rounded-sm border border-primary/10 bg-primary/[0.03] px-4 py-3">
                            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-primary/40">Đơn được chọn</p>
                            <p className="text-[20px] font-black text-primary mt-1">{rows.length + blockedOrders.length}</p>
                        </div>
                        <div className="rounded-sm border border-green-200 bg-green-50 px-4 py-3">
                            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-green-700/60">Có thể gửi nhanh</p>
                            <p className="text-[20px] font-black text-green-700 mt-1">{editableRows.length}</p>
                        </div>
                        <div className="rounded-sm border border-red-200 bg-red-50 px-4 py-3">
                            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-red-700/60">Đã có luồng gửi</p>
                            <p className="text-[20px] font-black text-red-700 mt-1">{blockedOrders.length}</p>
                        </div>
                    </div>

                    <div className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-3">
                        <p className="text-[11px] font-black uppercase tracking-[0.16em] text-amber-700/80">2 luồng gửi nhanh</p>
                        <div className="mt-1 space-y-1.5 text-[12px] font-semibold text-amber-800">
                            <p><span className="font-black">Qua đơn vị vận chuyển</span>: lưu tay vận đơn nội bộ, có mã vận đơn nhưng không gọi API hãng vận chuyển.</p>
                            <p><span className="font-black">Gửi ngoài</span>: ghi nhận tự giao, xe ôm, xe khách hoặc cách gửi khác; không tạo mã vận đơn và không ép logic của đơn vị vận chuyển.</p>
                        </div>
                    </div>

                    {blockedOrders.length > 0 && (
                        <div className="rounded-sm border border-red-200 bg-red-50 px-4 py-4">
                            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-red-700/70">Đơn đã có luồng gửi nên bị khóa</p>
                            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                                {blockedOrders.map((row) => (
                                    <div key={row.id} className="rounded-sm border border-red-200 bg-white px-3 py-3">
                                        <p className="text-[13px] font-black text-primary">{row.order_number}</p>
                                        <p className="text-[12px] text-primary/60 mt-1">{row.customer_name || 'Chưa có tên khách'}</p>
                                        <p className="text-[12px] text-red-600 font-semibold mt-2">
                                            {row.locked_message || 'Đơn này đã được gửi vận chuyển trước đó.'}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="rounded-sm border border-primary/10 overflow-hidden">
                        <div className="px-4 py-3 border-b border-primary/10 bg-[#fcfcfa] flex items-center justify-between gap-3">
                            <div>
                                <p className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/40">Danh sách nhập liệu</p>
                                <p className="text-[12px] text-primary/55 mt-1">Mỗi đơn có thể chọn luồng gửi riêng. Luồng Gửi ngoài không cần mã vận đơn.</p>
                            </div>
                            <div className="text-[11px] font-bold text-primary/40 whitespace-nowrap">
                                {editableRows.length} dòng cần nhập
                            </div>
                        </div>

                        {editableRows.length === 0 ? (
                            <div className="px-4 py-10 text-center text-[13px] font-bold text-primary/40">
                                Không còn đơn hợp lệ để gửi vận chuyển nhanh.
                            </div>
                        ) : (
                            <div className="divide-y divide-primary/10">
                                {editableRows.map((row) => {
                                    const rowMode = normalizeQuickDispatchMode(row.mode);

                                    return (
                                        <div key={row.id} className="px-4 py-4 grid grid-cols-1 xl:grid-cols-[220px,1fr] gap-4 items-start">
                                        <div className="rounded-sm border border-primary/10 bg-primary/[0.02] px-4 py-3">
                                            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-primary/35">Đơn hàng</p>
                                            <p className="text-[14px] font-black text-primary mt-1">{row.order_number}</p>
                                            <p className="text-[12px] text-primary/60 mt-1">{row.customer_name || 'Chưa có tên khách'}</p>
                                        </div>

                                            <div className="space-y-4">
                                                <div>
                                                    <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Luồng gửi</label>
                                                    <div className="inline-flex rounded-sm border border-primary/15 bg-[#fcfcfa] p-1 gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => onFieldChange(row.id, 'mode', QUICK_DISPATCH_MODE_MANUAL)}
                                                            className={`h-10 px-4 rounded-sm text-[12px] font-black transition-all ${
                                                                rowMode === QUICK_DISPATCH_MODE_MANUAL
                                                                    ? 'bg-primary text-white shadow-sm'
                                                                    : 'text-primary/55 hover:bg-primary/5'
                                                            }`}
                                                        >
                                                            Qua đơn vị VC
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => onFieldChange(row.id, 'mode', QUICK_DISPATCH_MODE_OUTSIDE)}
                                                            className={`h-10 px-4 rounded-sm text-[12px] font-black transition-all ${
                                                                rowMode === QUICK_DISPATCH_MODE_OUTSIDE
                                                                    ? 'bg-primary text-white shadow-sm'
                                                                    : 'text-primary/55 hover:bg-primary/5'
                                                            }`}
                                                        >
                                                            Gửi ngoài
                                                        </button>
                                                    </div>
                                                </div>

                                                {rowMode === QUICK_DISPATCH_MODE_OUTSIDE ? (
                                                    <div className="grid grid-cols-1 xl:grid-cols-[220px,1fr,180px] gap-4">
                                                        <div>
                                                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Hình thức gửi ngoài</label>
                                                            <select
                                                                value={row.outside_delivery_type || ''}
                                                                onChange={(event) => onFieldChange(row.id, 'outside_delivery_type', event.target.value)}
                                                                className="w-full h-11 rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:outline-none focus:border-primary"
                                                            >
                                                                <option value="">Chọn hình thức</option>
                                                                {OUTSIDE_DELIVERY_TYPE_OPTIONS.map((option) => (
                                                                    <option key={option.value} value={option.value}>{option.label}</option>
                                                                ))}
                                                            </select>
                                                        </div>

                                                        <div>
                                                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Người giao / nhà xe</label>
                                                            <input
                                                                type="text"
                                                                value={row.outside_contact_name || ''}
                                                                onChange={(event) => onFieldChange(row.id, 'outside_contact_name', event.target.value)}
                                                                placeholder="Ví dụ: Anh Nam, Nhà xe Phương Trang"
                                                                className="w-full h-11 rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:outline-none focus:border-primary"
                                                            />
                                                        </div>

                                                        <div>
                                                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Phí ship</label>
                                                            <input
                                                                type="text"
                                                                inputMode="numeric"
                                                                autoComplete="off"
                                                                value={row.shipping_cost}
                                                                onChange={(event) => onFieldChange(row.id, 'shipping_cost', event.target.value)}
                                                                placeholder="0"
                                                                className="w-full h-11 rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:outline-none focus:border-primary"
                                                            />
                                                        </div>

                                                        <div className="xl:col-span-3">
                                                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Ghi chú</label>
                                                            <textarea
                                                                rows={3}
                                                                value={row.outside_note || ''}
                                                                onChange={(event) => onFieldChange(row.id, 'outside_note', event.target.value)}
                                                                placeholder="Thông tin thêm về người giao, điểm hẹn, tuyến xe..."
                                                                className="w-full rounded-sm border border-primary/20 bg-white px-3 py-3 text-[13px] font-semibold text-primary focus:outline-none focus:border-primary resize-y"
                                                            />
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="grid grid-cols-1 xl:grid-cols-[1fr,240px,180px] gap-4">
                                                        <div>
                                                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Mã vận đơn</label>
                                                            <input
                                                                type="text"
                                                                value={row.tracking_number}
                                                                onChange={(event) => onFieldChange(row.id, 'tracking_number', event.target.value)}
                                                                placeholder="Nhập mã vận đơn"
                                                                className="w-full h-11 rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:outline-none focus:border-primary"
                                                            />
                                                        </div>

                                                        <div>
                                                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Đơn vị vận chuyển</label>
                                                            <input
                                                                type="text"
                                                                list="quick-dispatch-carriers"
                                                                value={row.carrier_name}
                                                                onChange={(event) => onFieldChange(row.id, 'carrier_name', event.target.value)}
                                                                placeholder="Ví dụ: Giao Hàng Nhanh"
                                                                className="w-full h-11 rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:outline-none focus:border-primary"
                                                            />
                                                        </div>

                                                        <div>
                                                            <label className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/50 block mb-2">Tiền ship</label>
                                                            <input
                                                                type="text"
                                                                inputMode="numeric"
                                                                autoComplete="off"
                                                                value={row.shipping_cost}
                                                                onChange={(event) => onFieldChange(row.id, 'shipping_cost', event.target.value)}
                                                                placeholder="0"
                                                                className="w-full h-11 rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary focus:outline-none focus:border-primary"
                                                            />
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <datalist id="quick-dispatch-carriers">
                        {carrierOptions.map((carrier) => (
                            <option key={carrier.id || carrier.code || carrier.name} value={carrier.name} />
                        ))}
                    </datalist>
                </div>

                <div className="px-6 py-4 border-t border-primary/10 bg-white flex items-center justify-between gap-3">
                    <p className="text-[11px] text-primary/45 font-bold">
                        Qua đơn vị VC sẽ tạo vận đơn nội bộ. Gửi ngoài sẽ tự sinh mã vận đơn nội bộ dạng shipngoai..., nhưng không sinh shipment nội bộ.
                    </p>
                    <div className="flex items-center gap-3">
                        <button type="button" onClick={onClose} className="h-10 px-4 rounded-sm border border-primary/20 text-primary text-[12px] font-black uppercase tracking-wide hover:bg-primary/5">
                            Đóng
                        </button>
                        <button
                            type="button"
                            onClick={onSubmit}
                            disabled={submitting || editableRows.length === 0 || hasInvalidRow}
                            className="h-10 px-5 rounded-sm bg-primary text-white text-[12px] font-black uppercase tracking-wide hover:bg-primary/90 disabled:opacity-50"
                        >
                            {submitting ? 'Đang lưu...' : 'Lưu gửi vận chuyển nhanh'}
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};

const BulkOrderAttributesModal = ({ open, attributes, selectedCount, submitting, onClose, onSubmit }) => {
    const [drafts, setDrafts] = useState({});

    if (!open || typeof document === 'undefined') return null;

    const setDraft = (attributeId, patch) => {
        setDrafts((current) => ({
            ...current,
            [attributeId]: {
                enabled: false,
                clear: false,
                value: '',
                ...(current[attributeId] || {}),
                ...patch,
            },
        }));
    };

    const toggleOption = (attributeId, optionValue) => {
        const currentValues = Array.isArray(drafts[attributeId]?.value) ? drafts[attributeId].value : [];
        const nextValues = currentValues.includes(optionValue)
            ? currentValues.filter((value) => value !== optionValue)
            : [...currentValues, optionValue];
        setDraft(attributeId, { enabled: true, clear: false, value: nextValues });
    };

    const payload = Object.entries(drafts).reduce((result, [attributeId, draft]) => {
        if (!draft?.enabled) return result;
        result[attributeId] = draft.clear ? null : draft.value;
        return result;
    }, {});
    const updateCount = Object.keys(payload).length;

    return createPortal(
        <div className="fixed inset-0 z-[1400] flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-sm" onMouseDown={onClose}>
            <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-primary/15 bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
                <div className="flex items-center justify-between gap-3 border-b border-primary/10 px-5 py-4">
                    <div>
                        <h3 className="text-[16px] font-black text-primary">Cập nhật thuộc tính hàng loạt</h3>
                        <p className="mt-1 text-[12px] font-semibold text-primary/50">Áp dụng cùng giá trị cho {selectedCount} đơn đang chọn.</p>
                    </div>
                    <button type="button" onClick={onClose} className="inline-flex size-9 items-center justify-center rounded-full text-primary/45 hover:bg-primary/5 hover:text-primary" aria-label="Đóng">
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto p-5">
                    {attributes.map((attribute) => {
                        const draft = drafts[attribute.id] || { enabled: false, clear: false, value: '' };
                        const isMultiValue = attribute.frontend_type === 'checkbox';
                        const options = Array.isArray(attribute.options) ? attribute.options : [];

                        return (
                            <div key={attribute.id} className={`rounded-lg border p-3 transition ${draft.enabled ? 'border-primary/30 bg-primary/[0.025]' : 'border-primary/10 bg-white'}`}>
                                <label className="flex cursor-pointer items-center gap-3">
                                    <input
                                        type="checkbox"
                                        checked={Boolean(draft.enabled)}
                                        onChange={(event) => setDraft(attribute.id, { enabled: event.target.checked })}
                                        className="size-4 accent-primary"
                                    />
                                    <span className="text-[13px] font-black text-primary">{attribute.name}</span>
                                </label>

                                {draft.enabled && (
                                    <div className="mt-3 pl-7">
                                        <label className="mb-2 flex items-center gap-2 text-[11px] font-bold text-primary/55">
                                            <input
                                                type="checkbox"
                                                checked={Boolean(draft.clear)}
                                                onChange={(event) => setDraft(attribute.id, { clear: event.target.checked })}
                                                className="size-4 accent-brick"
                                            />
                                            Xóa giá trị hiện tại
                                        </label>

                                        {!draft.clear && isMultiValue && options.length > 0 && (
                                            <div className="flex flex-wrap gap-2">
                                                {options.map((option) => {
                                                    const checked = Array.isArray(draft.value) && draft.value.includes(option.value);
                                                    return (
                                                        <label key={option.id || option.value} className={`cursor-pointer rounded-full border px-3 py-1.5 text-[12px] font-bold ${checked ? 'border-primary bg-primary text-white' : 'border-primary/15 bg-white text-primary'}`}>
                                                            <input type="checkbox" checked={checked} onChange={() => toggleOption(attribute.id, option.value)} className="sr-only" />
                                                            {option.value}
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        )}

                                        {!draft.clear && !isMultiValue && options.length > 0 && (
                                            <select
                                                value={draft.value ?? ''}
                                                onChange={(event) => setDraft(attribute.id, { value: event.target.value })}
                                                className="h-10 w-full rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-bold text-primary outline-none focus:border-primary"
                                            >
                                                <option value="">Chọn giá trị</option>
                                                {options.map((option) => <option key={option.id || option.value} value={option.value}>{option.value}</option>)}
                                            </select>
                                        )}

                                        {!draft.clear && options.length === 0 && (
                                            attribute.frontend_type === 'textarea' ? (
                                                <textarea
                                                    rows={3}
                                                    value={draft.value ?? ''}
                                                    onChange={(event) => setDraft(attribute.id, { value: event.target.value })}
                                                    className="w-full rounded-sm border border-primary/20 bg-white px-3 py-2 text-[13px] font-semibold text-primary outline-none focus:border-primary"
                                                />
                                            ) : (
                                                <input
                                                    type={attribute.frontend_type === 'date' ? 'date' : 'text'}
                                                    value={draft.value ?? ''}
                                                    onChange={(event) => setDraft(attribute.id, { value: event.target.value })}
                                                    className="h-10 w-full rounded-sm border border-primary/20 bg-white px-3 text-[13px] font-semibold text-primary outline-none focus:border-primary"
                                                />
                                            )
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    {attributes.length === 0 && (
                        <div className="rounded-lg border border-dashed border-primary/15 px-5 py-10 text-center text-[13px] font-semibold text-primary/45">Chưa có thuộc tính đơn hàng để cập nhật.</div>
                    )}
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-primary/10 bg-slate-50 px-5 py-4">
                    <span className="text-[12px] font-bold text-primary/50">{updateCount} thuộc tính sẽ được cập nhật</span>
                    <div className="flex items-center gap-2">
                        <button type="button" onClick={onClose} className="h-10 rounded-sm border border-primary/15 bg-white px-4 text-[12px] font-black text-primary hover:bg-primary/5">Hủy</button>
                        <button
                            type="button"
                            onClick={() => onSubmit(payload)}
                            disabled={submitting || updateCount === 0}
                            className="h-10 rounded-sm bg-primary px-5 text-[12px] font-black text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                            {submitting ? 'Đang cập nhật...' : 'Cập nhật đơn đã chọn'}
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};

const OrderList = () => {
    const { user } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const [activeAccountId, setActiveAccountId] = useState(() => readActiveAccountId());
    const canViewCost = hasAdminDataPermission(user, 'cost.view', activeAccountId);
    const canViewCustomerPhone = hasAdminDataPermission(user, 'customer_phone.view', activeAccountId);
    const canCreateOrders = hasAdminPermission(user, 'orders.create', activeAccountId);
    const canDeleteOrders = hasAdminPermission(user, 'orders.delete_soft', activeAccountId);
    const canDeleteOrdersPermanently = hasAdminPermission(user, 'orders.delete_permanent', activeAccountId);
    const activeAccountStorageKey = activeAccountId || 'default';
    const activeSiteStorageKey = typeof window === 'undefined'
        ? 'default'
        : (window.localStorage.getItem('activeSiteCode') || 'default');
    const orderColumnStorageKey = useMemo(() => buildOrderColumnStorageKey({
        userId: user?.id || user?.email || 'default',
        accountId: activeAccountStorageKey,
        siteCode: activeSiteStorageKey,
    }), [activeAccountStorageKey, activeSiteStorageKey, user?.email, user?.id]);
    const isActiveAccountReady = Boolean(activeAccountId);
    const returnWorkbenchStorageScopeKey = `${activeAccountStorageKey}::${activeSiteStorageKey}`;
    const filterRef = useRef(null);
    const columnSettingsRef = useRef(null);
    const initialListParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
    const routeOrderScope = useMemo(() => parseOrderListRouteScope(location.search), [location.search]);
    const routeReportScope = useMemo(
        () => readOrderReportDrilldownScope(routeOrderScope.reportScopeKey),
        [routeOrderScope.reportScopeKey],
    );
    const routeScopedOrderIds = useMemo(
        () => parseOrderIdList(routeReportScope?.filters?.order_ids?.length ? routeReportScope.filters.order_ids : routeOrderScope.orderIds),
        [routeOrderScope.orderIds, routeReportScope?.filters?.order_ids],
    );
    const routeOrderIdsKey = routeScopedOrderIds.join(',');
    const routeScopedFilters = useMemo(() => (
        routeReportScope?.filters
            ? normalizeStoredOrderFilters(routeReportScope.filters, '', routeScopedOrderIds)
            : null
    ), [routeOrderIdsKey, routeReportScope?.filters]);
    const routeScopedFiltersKey = routeReportScope?.filters
        ? `report:${routeOrderScope.reportScopeKey}`
        : (routeOrderIdsKey ? `orders:${routeOrderIdsKey}` : '');
    const hasRouteScopedFilters = Boolean(routeScopedFiltersKey);
    const initialView = useMemo(() => getOrderListViewFromParams(initialListParams), [initialListParams]);
    const initialStoredListState = useMemo(() => readPersistedOrderListState({
        expectedView: initialView,
        fallbackSearch: routeScopedOrderIds.length
            ? ''
            : (typeof window === 'undefined' ? '' : (window.localStorage.getItem('order_list_search_current') || '')),
        orderIds: routeScopedOrderIds,
    }), [initialView, routeOrderIdsKey, routeScopedOrderIds]);
    const initialFastReturnState = useMemo(() => buildInitialOrderListFastReturnState({
        expectedView: initialView,
        accountId: activeAccountId,
        expectedFilters: routeScopedFilters || initialStoredListState.filters,
        fallbackPagination: initialStoredListState.pagination,
    }), [activeAccountId, initialStoredListState.filters, initialStoredListState.pagination, initialView, routeScopedFilters]);
    const [orderStatuses, setOrderStatuses] = useState([]);
    const [profitCenters, setProfitCenters] = useState([]);
    const [orders, setOrders] = useState(() => initialFastReturnState?.orders || []);
    const [orderSummary, setOrderSummary] = useState(() => initialFastReturnState?.summary || createEmptyOrderListSummary());
    const [outsideDeliveryUnpaidSummary, setOutsideDeliveryUnpaidSummary] = useState(() => (
        initialFastReturnState?.outsideDeliveryUnpaidSummary || createEmptyOrderListSummary()
    ));
    const [allAttributes, setAllAttributes] = useState([]);
    const [tableColumns, setTableColumns] = useState(() => ORDER_TABLE_COLUMNS);
    const permittedTableColumns = useMemo(
        () => (canViewCost ? tableColumns : tableColumns.filter((column) => column.id !== ORDER_COST_TOTAL_COLUMN_ID)),
        [canViewCost, tableColumns]
    );
    const [loading, setLoading] = useState(() => !initialFastReturnState);
    const [selectedIds, setSelectedIdsState] = useState([]);
    const selectedIdsRef = useRef(selectedIds);
    const setSelectedIds = useCallback((value) => {
        const nextValue = typeof value === 'function'
            ? value(selectedIdsRef.current)
            : value;
        const normalizedValue = parseOrderIdList(nextValue);
        selectedIdsRef.current = normalizedValue;
        setSelectedIdsState(normalizedValue);
    }, []);
    const [showSelectedOnly, setShowSelectedOnlyState] = useState(false);
    const showSelectedOnlyRef = useRef(showSelectedOnly);
    const setShowSelectedOnly = useCallback((value) => {
        const nextValue = Boolean(
            typeof value === 'function'
                ? value(showSelectedOnlyRef.current)
                : value
        );
        showSelectedOnlyRef.current = nextValue;
        setShowSelectedOnlyState(nextValue);
    }, []);
    const selectedOnlyRestorePageRef = useRef(null);
    const [returnWorkbenchIds, setReturnWorkbenchIds] = useState(() => loadOrderReturnWorkbenchOrderIds());
    const [quickSelectPanelOpen, setQuickSelectPanelOpen] = useState(false);
    const [quickSelectInput, setQuickSelectInput] = useState('');
    const [quickSelectLoading, setQuickSelectLoading] = useState(false);
    const [quickSelectResult, setQuickSelectResult] = useState(null);
    const [showFilters, setShowFilters] = useState(false);
    const [showColumnSettings, setShowColumnSettings] = useState(false);
    const [bulkAttributeOpen, setBulkAttributeOpen] = useState(false);
    const [bulkAttributeSubmitting, setBulkAttributeSubmitting] = useState(false);
    const [currentView, setCurrentView] = useState(() => initialView);
    const [copiedText, setCopiedText] = useState(null);
    const [statusMenuOrderId, setStatusMenuOrderId] = useState(null);
    const [sourceUpdatingOrderId, setSourceUpdatingOrderId] = useState(null);
    const [productPopupOrderId, setProductPopupOrderId] = useState(null);
    const [inventorySlipOrderId, setInventorySlipOrderId] = useState(null);
    const [inventorySlipRefreshKey, setInventorySlipRefreshKey] = useState(0);
    const [batchReturnModal, setBatchReturnModal] = useState({
        open: false,
        mode: 'create',
        documentId: null,
        orderIds: [],
    });
    const [importCostRefreshModal, setImportCostRefreshModal] = useState({
        open: false,
        scope: IMPORT_COST_REFRESH_SCOPE_RANGE,
        date_from: '',
        date_to: '',
        product_scope: IMPORT_COST_REFRESH_PRODUCT_SCOPE_ALL,
        selected_products: [],
        submitting: false,
    });
    const productPopupAnchorRef = useRef(null);
    const statusMenuAnchorRef = useRef(null);
    const statusMenuRef = useRef(null);

    const [notification, setNotification] = useState(null);
    const [printingOrders, setPrintingOrders] = useState(false);
    const [printHistoryOpen, setPrintHistoryOpen] = useState(false);
    const [printTemplateState, setPrintTemplateState] = useState({
        open: false,
        ids: [],
    });
    const [exportingPdf, setExportingPdf] = useState(false);
    const [vtpExportOpen, setVtpExportOpen] = useState(false);
    const [vtpTrackingImportOpen, setVtpTrackingImportOpen] = useState(false);
    const [vtpExporting, setVtpExporting] = useState(false);
    const [vtpGoodsName, setVtpGoodsName] = useState('Gốm sứ dễ vỡ');
    const [vtpReinforceGoods, setVtpReinforceGoods] = useState(true);
    const [printConfirmState, setPrintConfirmState] = useState({
        open: false,
        ids: [],
        printableCount: 0,
        submitting: false,
        session: null,
        template: DEFAULT_ORDER_PRINT_TEMPLATE,
        sourceHistoryId: null,
    });
    const [shippingAlerts, setShippingAlerts] = useState([]);
    const [showShippingAlerts, setShowShippingAlerts] = useState(false);
    const [shippingAlertUnread, setShippingAlertUnread] = useState([]);

    useEffect(() => () => {
        closePrintSession(printConfirmState.session);
    }, [printConfirmState.session]);
    const [shippingSoundSettings, setShippingSoundSettings] = useState(() => {
        const saved = localStorage.getItem(SHIPPING_SOUND_STORAGE_KEY);
        return saved ? JSON.parse(saved) : defaultSoundSettings;
    });
    const [dispatchModalOpen, setDispatchModalOpen] = useState(false);
    const [dispatchPreview, setDispatchPreview] = useState(null);
    const [dispatchPreviewLoading, setDispatchPreviewLoading] = useState(false);
    const [dispatchSubmitting, setDispatchSubmitting] = useState(false);
    const [cancelDispatchSubmitting, setCancelDispatchSubmitting] = useState(false);
    const [quickDispatchModalOpen, setQuickDispatchModalOpen] = useState(false);
    const [quickDispatchSubmitting, setQuickDispatchSubmitting] = useState(false);
    const [quickDispatchRows, setQuickDispatchRows] = useState({});
    const [warehousePickingReplacementOpen, setWarehousePickingReplacementOpen] = useState(false);
    const [warehousePickingReplacementOrders, setWarehousePickingReplacementOrders] = useState([]);
    const [warehousePickingReplacementRows, setWarehousePickingReplacementRows] = useState([]);
    const [warehousePickingReplacementLoading, setWarehousePickingReplacementLoading] = useState(false);
    const [warehousePickingReplacementSaving, setWarehousePickingReplacementSaving] = useState(false);
    const [warehousePickingReplacementSearch, setWarehousePickingReplacementSearch] = useState('');
    const [warehousePickingCategoryGroupUndo, setWarehousePickingCategoryGroupUndo] = useState({ id: '', rows: [] });
    const [warehousePickingDeclarationPrompt, setWarehousePickingDeclarationPrompt] = useState(EMPTY_WAREHOUSE_PICKING_DECLARATION_PROMPT);
    const [warehousePickingLeavePromptOpen, setWarehousePickingLeavePromptOpen] = useState(false);
    const warehousePickingDeclarationDismissedRef = useRef(new Set());
    const warehousePickingBackGuardActiveRef = useRef(false);
    const warehousePickingBackGuardBypassRef = useRef(false);
    const warehousePickingBackGuardHandlingPopRef = useRef(false);
    const warehousePickingShouldPromptBackRef = useRef(false);
    const warehousePickingChangedCount = useMemo(
        () => warehousePickingReplacementRows.filter((row) => !isWarehousePickingRowUsingOriginal(row)).length,
        [warehousePickingReplacementRows]
    );
    const [connectedCarriers, setConnectedCarriers] = useState([]);
    const [manualCarrierOptions, setManualCarrierOptions] = useState([]);
    const [selectedCarrierCode, setSelectedCarrierCode] = useState('');
    const [dispatchWarehouses, setDispatchWarehouses] = useState([]);
    const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
    const [searchHistory, setSearchHistory] = useState(() => {
        const saved = localStorage.getItem('order_search_history');

        if (!saved) {
            return [];
        }

        try {
            const parsed = JSON.parse(saved);
            return (Array.isArray(parsed) ? parsed : [])
                .map((entry) => serializeKeywordTokens(parseKeywordTokens(entry)))
                .filter(Boolean);
        } catch (error) {
            console.warn('Cannot parse order search history.', error);
            return [];
        }
    });
    const [showSearchHistory, setShowSearchHistory] = useState(false);
    const [tempFilters, setTempFilters] = useState(null);
    const [openAttrId, setOpenAttrId] = useState(null);
    const [returnFollowupRefreshKey, setReturnFollowupRefreshKey] = useState(0);
    const searchContainerRef = useRef(null);
    const shippingAlertRef = useRef(null);
    const previousUnreadRef = useRef([]);
    const orderRequestAbortRef = useRef(null);
    const orderListAutoRefreshLastRunRef = useRef(0);
    const clearSearchResponseCacheRef = useRef(new Map());
    const suppressSearchSyncRef = useRef(false);
    const previousSearchDraftRef = useRef('');
    const pendingPersistedStateHydrationRef = useRef(initialStoredListState.hasState);
    const initialRestoredPageRef = useRef(initialStoredListState.pagination.current_page || 1);
    const hasInitializedCurrentViewRef = useRef(false);

    const [pagination, setPagination] = useState(() => initialFastReturnState?.pagination || initialStoredListState.pagination);
    const [filters, setFilters] = useState(() => routeScopedFilters || initialStoredListState.filters);

    const [sortConfig, setSortConfig] = useState(() => {
        const saved = localStorage.getItem('order_list_sort');
        return saved ? JSON.parse(saved) : { key: 'created_at', direction: 'desc', phase: 1 };
    });

    useEffect(() => {
        if (typeof window === 'undefined') {
            return undefined;
        }

        const syncActiveAccount = (event) => {
            const nextAccountId = String(event?.detail?.accountId || readActiveAccountId()).trim();
            setActiveAccountId((current) => (current === nextAccountId ? current : nextAccountId));
        };

        const handleStorage = (event) => {
            if (!event || event.key === null || event.key === 'activeAccountId') {
                syncActiveAccount(event);
            }
        };

        window.addEventListener(ACTIVE_ACCOUNT_CHANGED_EVENT, syncActiveAccount);
        window.addEventListener('storage', handleStorage);

        return () => {
            window.removeEventListener(ACTIVE_ACCOUNT_CHANGED_EVENT, syncActiveAccount);
            window.removeEventListener('storage', handleStorage);
        };
    }, []);

    useEffect(() => {
        migrateOrderColumnStorageKey(orderColumnStorageKey);
    }, [orderColumnStorageKey]);

    useEffect(() => {
        ensureOrderListFinancialColumnPreference(orderColumnStorageKey);
    }, [orderColumnStorageKey]);

    const {
        visibleColumns,
        availableColumns,
        renderedColumns,
        columnWidths,
        totalTableWidth,
        toggleColumn,
        handleColumnResize,
        handleHeaderDragStart,
        handleHeaderDrop,
        resetDefault,
        saveAsDefault,
        setAvailableColumns
    } = useTableColumns(
        orderColumnStorageKey,
        permittedTableColumns,
        { resetDefaultToSystem: true }
    );

    const [hasLoadedOrdersOnce, setHasLoadedOrdersOnce] = useState(() => Boolean(initialFastReturnState));
    const hasLoadedOrdersOnceRef = useRef(Boolean(initialFastReturnState));

    useEffect(() => {
        hasLoadedOrdersOnceRef.current = hasLoadedOrdersOnce;
    }, [hasLoadedOrdersOnce]);
    const isTrashView = currentView === 'trash';
    const isDraftView = currentView === 'draft';
    const isMainView = currentView === 'main';
    const isReturnFollowupView = currentView === RETURN_FOLLOWUP_VIEW;
    const isReturnWorkbenchView = currentView === RETURN_WORKBENCH_VIEW;
    const isOutsideDeliveryUnpaidFilterActive = isMainView && Boolean(filters[OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]);
    const outsideDeliveryUnpaidCount = Number(outsideDeliveryUnpaidSummary.order_count || 0);
    const canQuickSelect = (isMainView || isReturnWorkbenchView) && !hasRouteScopedFilters;
    const canCreateBatchReturn = isMainView || isReturnWorkbenchView;
    const currentViewMeta = LIST_VIEW_META[currentView] || LIST_VIEW_META.main;
    const workbenchOrderCount = returnWorkbenchIds.length;
    const statusMap = useMemo(
        () => new Map(orderStatuses.map((status) => [String(status.code), status])),
        [orderStatuses]
    );
    const profitCenterById = useMemo(
        () => new Map(profitCenters.map((center) => [String(center.id), center])),
        [profitCenters]
    );
    const profitManagerOptions = useMemo(() => {
        const managers = new Map();
        profitCenters.forEach((center) => {
            const managerId = Number(center.manager_user_id || center.manager?.id || 0);
            const managerName = String(center.manager_name || center.manager?.name || '').trim();
            if (managerId > 0 && managerName && !managers.has(managerId)) {
                managers.set(managerId, { id: managerId, name: managerName });
            }
        });

        return Array.from(managers.values()).sort((left, right) => left.name.localeCompare(right.name, 'vi'));
    }, [profitCenters]);
    const activeProfitManagerLabel = useMemo(() => {
        if (filters.profit_manager_id === 'unassigned') return 'Chưa gắn người quản lý';
        return profitManagerOptions.find((manager) => String(manager.id) === String(filters.profit_manager_id))?.name
            || filters.profit_manager_id;
    }, [filters.profit_manager_id, profitManagerOptions]);
    const activeStatusFilters = useMemo(
        () => buildOrderStatusFilterSelections(filters.status, statusMap),
        [filters.status, statusMap]
    );
    const activeStatusExcludeFilters = useMemo(
        () => buildOrderStatusFilterSelections(filters.status_exclude, statusMap),
        [filters.status_exclude, statusMap]
    );
    const tempStatusFilters = useMemo(
        () => buildOrderStatusFilterSelections(tempFilters?.status, statusMap),
        [tempFilters?.status, statusMap]
    );
    const activeSearchTerms = useMemo(
        () => buildOrderSearchTerms(filters),
        [filters.search_input, filters.search_terms]
    );
    const activeSearchValue = useMemo(
        () => serializeKeywordTokens(activeSearchTerms),
        [activeSearchTerms]
    );
    const normalizedActiveSearchTerms = useMemo(
        () => activeSearchTerms.map((term) => term.toLowerCase()),
        [activeSearchTerms]
    );
    const matchesAnySearchKeyword = useCallback((...values) => (
        normalizedActiveSearchTerms.some((term) => (
            values.some((value) => String(value || '').toLowerCase().includes(term))
        ))
    ), [normalizedActiveSearchTerms]);
    const orderSummaryItems = useMemo(() => ([
        {
            key: 'order_count',
            label: 'Tổng số đơn',
            value: formatNumber(orderSummary.order_count),
            className: 'text-primary',
        },
        {
            key: 'total_price',
            label: 'Tổng tiền đơn hàng',
            value: formatMoney(orderSummary.total_price),
            className: 'text-brick',
        },
        {
            key: 'shipping_fee_recorded',
            label: 'Ship đã có',
            value: formatMoney(orderSummary.shipping_fee_recorded),
            className: 'text-stone-600',
        },
        {
            key: 'shipping_fee_estimated',
            label: 'Ship tạm tính',
            value: formatMoney(orderSummary.shipping_fee_estimated),
            className: 'text-amber-700',
        },
        {
            key: 'shipping_fee_total',
            label: 'Tổng ship',
            value: formatMoney(orderSummary.shipping_fee_total),
            className: 'text-rose-700',
        },
        {
            key: 'goods_total',
            label: 'Tổng tiền hàng',
            value: formatMoney(orderSummary.goods_total),
            className: 'text-sky-700',
        },
    ]), [
        orderSummary.goods_total,
        orderSummary.order_count,
        orderSummary.shipping_fee_estimated,
        orderSummary.shipping_fee_recorded,
        orderSummary.shipping_fee_total,
        orderSummary.total_price,
    ]);
    const reportScopeSummaryItem = useMemo(() => {
        const summaryField = String(routeReportScope?.summary_field || '').trim();
        if (!summaryField) {
            return null;
        }

        const rawValue = orderSummary?.[summaryField];
        const isCountMetric = summaryField === 'order_count';

        return {
            key: `report-scope-${summaryField}`,
            label: routeReportScope?.metric_label || ORDER_SUMMARY_COMPACT_LABELS[summaryField] || 'Đang đối soát',
            value: isCountMetric ? formatNumber(rawValue) : formatMoney(rawValue),
            className: 'text-emerald-700',
        };
    }, [orderSummary, routeReportScope]);
    const displayedOrderSummaryItems = useMemo(
        () => (reportScopeSummaryItem ? [reportScopeSummaryItem, ...orderSummaryItems] : orderSummaryItems),
        [orderSummaryItems, reportScopeSummaryItem],
    );
    const carrierMap = useMemo(
        () => new Map(connectedCarriers.map((carrier) => [String(carrier.carrier_code), carrier])),
        [connectedCarriers]
    );
    const attributeMap = useMemo(
        () => new Map(allAttributes.map((attribute) => [Number(attribute.id), attribute])),
        [allAttributes]
    );
    const activeStatusMenuOrder = useMemo(
        () => orders.find((order) => String(order.id) === String(statusMenuOrderId)) || null,
        [orders, statusMenuOrderId]
    );
    const activeProductPopupOrder = useMemo(
        () => orders.find((order) => order.id === productPopupOrderId) || null,
        [orders, productPopupOrderId]
    );
    const selectedOrderMap = useMemo(
        () => new Map(orders.map((order) => [String(order.id), order])),
        [orders]
    );

    useEffect(() => {
        setReturnWorkbenchIds(loadOrderReturnWorkbenchOrderIds());
        setSelectedIds([]);
    }, [returnWorkbenchStorageScopeKey]);

    useEffect(() => {
        if (showSelectedOnly && selectedIds.length === 0) {
            selectedOnlyRestorePageRef.current = null;
            setShowSelectedOnly(false);
        }
    }, [selectedIds.length, setShowSelectedOnly, showSelectedOnly]);

    const buildQuickDispatchRows = useCallback((ids, existingRows = {}) => (
        ids.reduce((accumulator, id) => {
            const key = String(id);
            const order = selectedOrderMap.get(key);
            const previousRow = existingRows[key] || {};
            const outsideMeta = normalizeOutsideDeliveryMeta(order?.external_delivery_meta);

            accumulator[key] = {
                mode: normalizeQuickDispatchMode(previousRow.mode),
                tracking_number: previousRow.tracking_number ?? '',
                carrier_name: previousRow.carrier_name ?? order?.shipping_carrier_name ?? '',
                shipping_cost: previousRow.shipping_cost
                    ?? (resolveOrderInternalShippingFee(order) > 0 ? formatWholeMoneyInput(resolveOrderInternalShippingFee(order)) : ''),
                outside_delivery_type: previousRow.outside_delivery_type ?? outsideMeta?.delivery_type ?? '',
                outside_contact_name: previousRow.outside_contact_name ?? outsideMeta?.contact_name ?? '',
                outside_note: previousRow.outside_note ?? outsideMeta?.note ?? '',
            };

            return accumulator;
        }, {})
    ), [selectedOrderMap]);

    const quickDispatchOrderRows = useMemo(
        () => selectedIds.map((id) => {
            const key = String(id);
            const order = selectedOrderMap.get(key);
            const row = quickDispatchRows[key] || {};
            const activeShipment = order?.active_shipment || null;
            const hasLegacyMarker = hasLegacyQuickDispatchMarker(order);
            const locked = Boolean(activeShipment) || hasLegacyMarker;

            return {
                id,
                order_number: order?.order_number || `Đơn #${id}`,
                customer_name: order?.customer_name || '',
                mode: normalizeQuickDispatchMode(row.mode),
                tracking_number: row.tracking_number ?? '',
                carrier_name: row.carrier_name ?? '',
                shipping_cost: row.shipping_cost ?? '',
                outside_delivery_type: row.outside_delivery_type ?? '',
                outside_contact_name: row.outside_contact_name ?? '',
                outside_note: row.outside_note ?? '',
                locked,
                locked_message: locked ? buildQuickDispatchLockedMessage(order) : '',
            };
        }),
        [quickDispatchRows, selectedIds, selectedOrderMap]
    );

    const quickDispatchBlockedOrders = useMemo(
        () => quickDispatchOrderRows.filter((row) => row.locked),
        [quickDispatchOrderRows]
    );

    const quickDispatchEditableRows = useMemo(
        () => quickDispatchOrderRows.filter((row) => !row.locked),
        [quickDispatchOrderRows]
    );
    const selectedCancelDispatchState = useMemo(() => {
        const details = selectedIds.map((id) => {
            const order = selectedOrderMap.get(String(id));
            const eligibility = getCancelDispatchEligibility(order);

            return {
                id,
                order,
                ...eligibility,
            };
        });

        const validOrders = details.filter((item) => item.eligible);
        const invalidOrders = details.filter((item) => !item.eligible);

        return {
            details,
            validOrders,
            invalidOrders,
            validCount: validOrders.length,
            invalidCount: invalidOrders.length,
            canSubmit: validOrders.length > 0 && invalidOrders.length === 0,
            firstInvalidReason: invalidOrders[0]?.reason || '',
        };
    }, [selectedIds, selectedOrderMap]);

    const selectedBatchReturnState = useMemo(() => {
        const details = selectedIds.map((id) => {
            const order = selectedOrderMap.get(String(id));
            const isOfficial = String(order?.order_kind || MAIN_ORDER_KIND) === MAIN_ORDER_KIND;

            return {
                id,
                order,
                eligible: Boolean(order) && isOfficial,
                reason: !order
                    ? 'Không tìm thấy đơn hàng trong danh sách hiện tại.'
                    : (!isOfficial ? 'Chỉ đơn hàng chính mới được lập phiếu hoàn theo lô.' : ''),
            };
        });

        const validOrders = details.filter((item) => item.eligible);
        const invalidOrders = details.filter((item) => !item.eligible);

        return {
            details,
            validOrders,
            invalidOrders,
            canSubmit: validOrders.length > 0 && invalidOrders.length === 0,
            firstInvalidReason: invalidOrders[0]?.reason || '',
        };
    }, [selectedIds, selectedOrderMap]);

    const openBatchReturnCreateModal = useCallback(() => {
        if (!selectedBatchReturnState.canSubmit) return;

        setBatchReturnModal({
            open: true,
            mode: 'create',
            documentId: null,
            orderIds: selectedBatchReturnState.validOrders.map((item) => item.id),
        });
    }, [selectedBatchReturnState]);

    const openBatchReturnEditModal = useCallback((document) => {
        if (!document?.id) return;

        setBatchReturnModal({
            open: true,
            mode: 'edit',
            documentId: document.id,
            orderIds: [],
        });
    }, []);

    const closeBatchReturnModal = useCallback(() => {
        setBatchReturnModal((current) => ({
            ...current,
            open: false,
        }));
    }, []);

    const fetchInitialData = useCallback(async () => {
        if (!isActiveAccountReady) {
            return;
        }

        try {
            const response = await orderApi.getBootstrap({ mode: 'list' });
            const bootstrap = response.data || {};
            const nextStatuses = bootstrap.order_statuses || [];
            const nextAttributes = bootstrap.order_attributes || [];
            const nextCarriers = bootstrap.connected_carriers || [];
            const nextProfitCenters = bootstrap.profit_centers || [];

            setOrderStatuses(nextStatuses);
            setAllAttributes(nextAttributes);
            setConnectedCarriers(nextCarriers);
            setProfitCenters(nextProfitCenters);
            setOutsideDeliveryUnpaidSummary(normalizeOrderListSummary(bootstrap.outside_delivery_unpaid_summary));

            const attrColumns = nextAttributes.map(attr => ({
                id: `attr_${attr.id}`,
                label: attr.name,
                minWidth: '150px',
                isAttribute: true,
                attrId: attr.id
            }));

            const combinedColumns = [...ORDER_TABLE_COLUMNS, ...attrColumns];
            setTableColumns(combinedColumns);
            orderApi.preloadBootstrap({ mode: 'form' });
        } catch (error) { console.error("Error initial data", error); }
    }, [isActiveAccountReady]);

    const addToSearchHistory = (term) => {
        const normalizedTerm = serializeKeywordTokens(parseKeywordTokens(term));
        if (!normalizedTerm || normalizedTerm.length < 2) return;
        setSearchHistory(prev => {
            const normalizedKey = normalizedTerm.toLowerCase();
            const updated = [normalizedTerm, ...prev.filter(h => String(h).toLowerCase() !== normalizedKey)].slice(0, 10);
            localStorage.setItem('order_search_history', JSON.stringify(updated));
            return updated;
        });
    };

    const applyOrderListResponse = useCallback((payload = {}) => {
        const nextOrders = Array.isArray(payload.data) ? payload.data : [];
        const nextSummary = normalizeOrderListSummary(payload.summary, payload.total);
        const nextOutsideDeliveryUnpaidSummary = normalizeOrderListSummary(payload.outside_delivery_unpaid_summary);
        const nextPagination = {
            current_page: payload.current_page || 1,
            last_page: payload.last_page || 1,
            total: payload.total || 0,
            per_page: payload.per_page || pagination.per_page || 20,
        };

        setOrders(nextOrders);
        setOrderSummary(nextSummary);
        setOutsideDeliveryUnpaidSummary(nextOutsideDeliveryUnpaidSummary);
        setPagination(nextPagination);
        hasLoadedOrdersOnceRef.current = true;
        setHasLoadedOrdersOnce(true);

        writeOrderListFastReturnState({
            view: currentView,
            accountId: activeAccountId,
            filters,
            orders: nextOrders,
            summary: nextSummary,
            outsideDeliveryUnpaidSummary: nextOutsideDeliveryUnpaidSummary,
            pagination: nextPagination,
        });
    }, [activeAccountId, currentView, filters, pagination.per_page]);

    const rememberClearSearchResponse = useCallback((params, payload) => {
        if (!isOrderClearSearchCacheableParams(params)) {
            return;
        }

        const cachedPayload = cloneOrderListResponseForCache(payload);
        if (!cachedPayload) {
            return;
        }

        const cache = clearSearchResponseCacheRef.current;
        const cacheKey = buildOrderClearSearchCacheKey(activeAccountId, params);
        cache.delete(cacheKey);
        cache.set(cacheKey, cachedPayload);

        while (cache.size > ORDER_CLEAR_SEARCH_CACHE_LIMIT) {
            cache.delete(cache.keys().next().value);
        }
    }, [activeAccountId]);

    const restoreClearSearchResponse = useCallback((params) => {
        if (!isOrderClearSearchCacheableParams(params)) {
            return false;
        }

        const cache = clearSearchResponseCacheRef.current;
        const cacheKey = buildOrderClearSearchCacheKey(activeAccountId, params);
        const cachedPayload = cache.get(cacheKey);
        if (!cachedPayload) {
            return false;
        }

        cache.delete(cacheKey);
        cache.set(cacheKey, cachedPayload);
        applyOrderListResponse(cachedPayload);
        setLoading(false);

        return true;
    }, [activeAccountId, applyOrderListResponse]);

    const fetchOrders = useCallback(async (page = 1, currentFilters = filters, perPage = pagination.per_page, currentSort = sortConfig, options = {}) => {
        if (!isActiveAccountReady) {
            orderRequestAbortRef.current?.abort();
            setLoading(!hasLoadedOrdersOnceRef.current);
            return;
        }

        if (isReturnFollowupView) {
            orderRequestAbortRef.current?.abort();
            setLoading(false);
            return;
        }

        const nextPage = Math.max(1, Number(page) || 1);
        const normalizedPerPage = Math.max(1, Number(perPage) || pagination.per_page || 20);

        orderRequestAbortRef.current?.abort();
        const controller = new AbortController();
        orderRequestAbortRef.current = controller;
        const shouldShowLoading = !options.silentRefresh && (options.forceLoading || !hasLoadedOrdersOnceRef.current);
        setPagination((current) => ({
            ...current,
            current_page: nextPage,
            per_page: normalizedPerPage,
        }));
        if (shouldShowLoading) {
            setLoading(true);
        }
        try {
            const selectedOnlyIds = showSelectedOnlyRef.current
                ? parseOrderIdList(selectedIdsRef.current)
                : [];
            const explicitScopedIds = parseOrderIdList(currentFilters.order_ids);
            const scopedOrderIds = isReturnWorkbenchView
                ? (explicitScopedIds.length ? explicitScopedIds : returnWorkbenchIds)
                : explicitScopedIds;

            if (isReturnWorkbenchView && scopedOrderIds.length === 0) {
                setOrders([]);
                setOrderSummary(createEmptyOrderListSummary());
                setPagination((current) => ({
                    ...current,
                    current_page: 1,
                    last_page: 1,
                    total: 0,
                }));
                hasLoadedOrdersOnceRef.current = true;
                setHasLoadedOrdersOnce(true);
                return;
            }

            const params = buildOrderListRequestParams({
                filters: currentFilters,
                sortConfig: currentSort,
                page: nextPage,
                perPage: normalizedPerPage,
                isMainView,
                isDraftView,
                isTrashView,
                scopedOrderIds,
                selectedOnlyIds,
                canViewCustomerPhone,
            });

            const response = await orderApi.getAll(params, controller.signal);
            if (controller.signal.aborted) return;
            applyOrderListResponse(response.data);
            rememberClearSearchResponse(params, response.data);
        } catch (error) {
            if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError') return;
            console.error("Error fetching orders", error);
            setNotification({ type: 'error', message: 'Không thể tải danh sách đơn hàng.' });
        } finally {
            if (orderRequestAbortRef.current === controller) {
                orderRequestAbortRef.current = null;
                setLoading(false);
            }
        }
    }, [applyOrderListResponse, canViewCustomerPhone, filters, isActiveAccountReady, isDraftView, isMainView, isReturnFollowupView, isReturnWorkbenchView, isTrashView, pagination.per_page, rememberClearSearchResponse, returnWorkbenchIds, sortConfig]);

    const refreshOrdersSilently = useCallback(() => {
        if (!isActiveAccountReady || isReturnFollowupView || hasRouteScopedFilters) return;
        if (orderRequestAbortRef.current) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

        orderListAutoRefreshLastRunRef.current = Date.now();
        fetchOrders(
            pagination.current_page || 1,
            filters,
            pagination.per_page,
            sortConfig,
            { silentRefresh: true }
        );
    }, [fetchOrders, filters, hasRouteScopedFilters, isActiveAccountReady, isReturnFollowupView, pagination.current_page, pagination.per_page, sortConfig]);

    const handleOutsideDeliveryUnpaidToggle = useCallback(() => {
        const nextActive = !isOutsideDeliveryUnpaidFilterActive;
        const nextFilters = {
            ...filters,
            [OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]: nextActive,
            order_ids: [],
        };

        setFilters(nextFilters);
        setTempFilters((current) => (current ? {
            ...current,
            [OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]: nextActive,
            order_ids: [],
        } : current));
        setSelectedIds([]);
        setShowSelectedOnly(false);
        setQuickSelectResult(null);

        if (!isMainView) {
            setCurrentView('main');
            navigate(buildOrderListUrl('main'));
            return;
        }

        fetchOrders(1, nextFilters);
    }, [fetchOrders, filters, isMainView, isOutsideDeliveryUnpaidFilterActive, navigate, setSelectedIds, setShowSelectedOnly]);

    const handleBatchReturnSaved = useCallback(async (payload) => {
        closeBatchReturnModal();
        setInventorySlipRefreshKey((current) => current + 1);
        let nextFetchFilters = filters;

        if (batchReturnModal.mode === 'create') {
            const sourceOrderIds = parseOrderIdList(
                Array.isArray(payload?.source_orders)
                    ? payload.source_orders.map((order) => order?.id)
                    : (Array.isArray(payload?.orders)
                        ? payload.orders.map((order) => order?.id)
                        : batchReturnModal.orderIds)
            );

            if (sourceOrderIds.length) {
                const nextWorkbenchIds = removeOrderIdsFromReturnWorkbench(sourceOrderIds);
                setReturnWorkbenchIds(nextWorkbenchIds);
                setSelectedIds((current) => current.filter((id) => !sourceOrderIds.includes(Number(id))));
                if (filters.order_ids?.length) {
                    const nextScopedIds = filters.order_ids.filter((id) => !sourceOrderIds.includes(Number(id)));
                    nextFetchFilters = { ...filters, order_ids: nextScopedIds };
                    setFilters(nextFetchFilters);
                    setTempFilters((current) => (current ? { ...current, order_ids: nextScopedIds } : current));
                }
            }
        }

        await fetchOrders(pagination.current_page || 1, nextFetchFilters);
    }, [batchReturnModal.mode, batchReturnModal.orderIds, closeBatchReturnModal, fetchOrders, filters, pagination.current_page]);

    const handleQuickSelect = useCallback(async () => {
        const codes = parseQuickSelectCodes(quickSelectInput);
        if (!codes.length) {
            setNotification({ type: 'error', message: 'Nhập ít nhất một mã để chọn nhanh.' });
            return;
        }

        setQuickSelectLoading(true);

        try {
            const explicitScopedIds = parseOrderIdList(filters.order_ids);
            const payload = buildOrderListRequestParams({
                filters,
                sortConfig,
                page: 1,
                perPage: pagination.per_page,
                isDraftView,
                isTrashView,
                scopedOrderIds: isReturnWorkbenchView
                    ? (explicitScopedIds.length ? explicitScopedIds : returnWorkbenchIds)
                    : explicitScopedIds,
                canViewCustomerPhone,
            });

            delete payload.page;
            delete payload.per_page;
            delete payload.sort_by;
            delete payload.sort_order;

            const response = await orderApi.quickSelect({
                ...payload,
                codes,
            });

            const result = {
                ...response.data,
                resolved_order_ids: parseOrderIdList(response.data?.resolved_order_ids),
                resolved_orders: Array.isArray(response.data?.resolved_orders) ? response.data.resolved_orders : [],
                missing_codes: Array.isArray(response.data?.missing_codes) ? response.data.missing_codes : [],
                duplicate_codes: Array.isArray(response.data?.duplicate_codes) ? response.data.duplicate_codes : [],
                summary: {
                    submitted_count: Number(response.data?.summary?.submitted_count || codes.length),
                    matched_count: Number(response.data?.summary?.matched_count || 0),
                    missing_count: Number(response.data?.summary?.missing_count || 0),
                    duplicate_count: Number(response.data?.summary?.duplicate_count || 0),
                },
            };

            setQuickSelectResult(result);

            if (result.resolved_order_ids.length > 0) {
                const nextFilters = {
                    ...filters,
                    order_ids: result.resolved_order_ids,
                };

                setFilters(nextFilters);
                setTempFilters((prev) => (prev ? { ...prev, order_ids: result.resolved_order_ids } : prev));
                setSelectedIds(result.resolved_order_ids);
                await fetchOrders(1, nextFilters);
            } else {
                setSelectedIds([]);

                if (filters.order_ids?.length && !routeOrderIdsKey) {
                    const nextFilters = {
                        ...filters,
                        order_ids: [],
                    };

                    setFilters(nextFilters);
                    setTempFilters((prev) => (prev ? { ...prev, order_ids: [] } : prev));
                    await fetchOrders(1, nextFilters);
                }
            }

            const messageParts = [];
            if (result.summary.matched_count > 0) {
                messageParts.push(`đã chọn ${result.summary.matched_count} đơn`);
            }
            if (result.summary.missing_count > 0) {
                messageParts.push(`${result.summary.missing_count} mã không thấy`);
            }
            if (result.summary.duplicate_count > 0) {
                messageParts.push(`${result.summary.duplicate_count} mã bị trùng`);
            }

            setNotification({
                type: result.summary.matched_count > 0 ? 'success' : 'error',
                message: messageParts.length
                    ? `Chọn nhanh: ${messageParts.join(' • ')}.`
                    : 'Chưa có kết quả chọn nhanh.',
            });
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể dò danh sách chọn nhanh.',
            });
        } finally {
            setQuickSelectLoading(false);
        }
    }, [
        fetchOrders,
        filters,
        isDraftView,
        isReturnWorkbenchView,
        isTrashView,
        pagination.per_page,
        quickSelectInput,
        returnWorkbenchIds,
        routeOrderIdsKey,
        sortConfig,
        canViewCustomerPhone,
    ]);

    const handleMoveSelectedToReturnWorkbench = useCallback(async () => {
        if (!selectedIds.length) return;

        const eligibleIds = selectedBatchReturnState.validOrders.map((item) => item.id);
        if (!eligibleIds.length) {
            setNotification({
                type: 'error',
                message: selectedBatchReturnState.firstInvalidReason || 'Không có đơn hợp lệ để đưa vào mục tạm.',
            });
            return;
        }

        const beforeCount = returnWorkbenchIds.length;
        const nextWorkbenchIds = addOrderIdsToReturnWorkbench(eligibleIds);
        const addedCount = Math.max(0, nextWorkbenchIds.length - beforeCount);
        const skippedCount = selectedIds.length - eligibleIds.length;

        setReturnWorkbenchIds(nextWorkbenchIds);
        setSelectedIds([]);
        setNotification({
            type: 'success',
            message: addedCount > 0
                ? `Đã đưa ${addedCount} đơn vào mục tạm${skippedCount > 0 ? `, bỏ qua ${skippedCount} đơn không hợp lệ` : ''}.`
                : 'Các đơn hợp lệ đã có sẵn trong mục tạm.',
        });

        if (isReturnWorkbenchView) {
            await fetchOrders(1, { ...filters, order_ids: [] });
        }
    }, [
        fetchOrders,
        filters,
        isReturnWorkbenchView,
        returnWorkbenchIds.length,
        selectedBatchReturnState.firstInvalidReason,
        selectedBatchReturnState.validOrders,
        selectedIds.length,
    ]);

    const handleRemoveSelectedFromReturnWorkbench = useCallback(async () => {
        if (!selectedIds.length) return;

        const nextWorkbenchIds = removeOrderIdsFromReturnWorkbench(selectedIds);
        setReturnWorkbenchIds(nextWorkbenchIds);
        setSelectedIds([]);
        setNotification({
            type: 'success',
            message: `Đã gỡ ${selectedIds.length} đơn khỏi mục tạm.`,
        });

        if (isReturnWorkbenchView) {
            await fetchOrders(1, { ...filters, order_ids: [] });
        }
    }, [fetchOrders, filters, isReturnWorkbenchView, selectedIds]);

    const handleClearReturnWorkbench = useCallback(async () => {
        if (!returnWorkbenchIds.length) return;
        if (!window.confirm('Xóa toàn bộ đơn khỏi mục tạm hoàn?')) return;

        const nextWorkbenchIds = clearOrderReturnWorkbench();
        setReturnWorkbenchIds(nextWorkbenchIds);
        setSelectedIds([]);
        setNotification({
            type: 'success',
            message: 'Đã làm trống mục tạm hoàn.',
        });

        if (isReturnWorkbenchView) {
            await fetchOrders(1, { ...filters, order_ids: [] });
        }
    }, [fetchOrders, filters, isReturnWorkbenchView, returnWorkbenchIds.length]);

    useEffect(() => {
        if (!isActiveAccountReady) {
            return;
        }

        fetchInitialData();
    }, [fetchInitialData, isActiveAccountReady]);

    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const nextView = params.get('view');
        setCurrentView(['draft', 'trash', RETURN_FOLLOWUP_VIEW, RETURN_WORKBENCH_VIEW].includes(nextView) ? nextView : 'main');
    }, [location.search]);

    useEffect(() => {
        setSelectedIds([]);
        setStatusMenuOrderId(null);
        setProductPopupOrderId(null);
        setInventorySlipOrderId(null);
    }, [currentView]);

    useEffect(() => {
        if (!isActiveAccountReady) {
            return;
        }

        if (!hasRouteScopedFilters) {
            if (filters.order_ids?.length || filters.inventory_product_ids?.length || filters.inventory_stock_scope) {
                const nextFilters = {
                    ...filters,
                    order_ids: [],
                    inventory_product_ids: [],
                    inventory_stock_scope: '',
                };
                setFilters(nextFilters);
                setTempFilters((prev) => (prev ? {
                    ...prev,
                    order_ids: [],
                    inventory_product_ids: [],
                    inventory_stock_scope: '',
                } : prev));
                fetchOrders(1, nextFilters);
            }
            return;
        }

        localStorage.removeItem('order_list_search_current');
        suppressSearchSyncRef.current = true;

        const nextFilters = routeScopedFilters || createDefaultOrderFilters('', routeScopedOrderIds);
        setFilters((prev) => (
            areOrderIdListsEqual(prev.order_ids, nextFilters.order_ids) && !prev.search_terms?.length && !prev.search_input && !prev.status?.length
                && !prev.status_exclude?.length
                && !prev.customer_name && !prev.order_number && !prev.created_at_from && !prev.created_at_to
                && !prev.customer_phone && !prev.order_type?.length && !prev.shipping_address
                && !prev.profit_manager_id
                && !prev.shipping_carrier_code && !prev.export_slip_state && !prev.return_slip_state
                && !prev.shipping_dispatched_from && !prev.shipping_dispatched_to
                && !prev[OUTSIDE_DELIVERY_UNPAID_FILTER_KEY]
                && !prev.inventory_product_ids?.length && !prev.inventory_stock_scope
                && Object.keys(prev.attributes || {}).length === 0
                ? prev
                : nextFilters
        ));
        setTempFilters((prev) => (prev ? nextFilters : prev));
        setSelectedIds([]);
        setStatusMenuOrderId(null);
        setProductPopupOrderId(null);
        setInventorySlipOrderId(null);
        fetchOrders(1, nextFilters);
    }, [fetchOrders, filters, hasRouteScopedFilters, isActiveAccountReady, routeScopedFilters, routeScopedFiltersKey, routeScopedOrderIds]);

    useEffect(() => {
        if (!pendingPersistedStateHydrationRef.current || hasRouteScopedFilters) {
            return;
        }

        suppressSearchSyncRef.current = true;

        const restoredSearchValue = serializeKeywordTokens(buildOrderSearchTerms(initialStoredListState.filters));
        if (restoredSearchValue) {
            localStorage.setItem('order_list_search_current', restoredSearchValue);
        } else {
            localStorage.removeItem('order_list_search_current');
        }

        pendingPersistedStateHydrationRef.current = false;
    }, [hasRouteScopedFilters, initialStoredListState.filters]);

    useEffect(() => {
        if (suppressSearchSyncRef.current) {
            suppressSearchSyncRef.current = false;
            return undefined;
        }

        const timer = setTimeout(() => {
            if (activeSearchValue !== (localStorage.getItem('order_list_search_current') || '')) {
                if (activeSearchValue) {
                    localStorage.setItem('order_list_search_current', activeSearchValue);
                    fetchOrders(1);
                    if (!filters.search_input) {
                        addToSearchHistory(activeSearchValue);
                    }
                } else if (localStorage.getItem('order_list_search_current')) {
                    localStorage.removeItem('order_list_search_current');
                    fetchOrders(1);
                }
            }
        }, 250);
        return () => clearTimeout(timer);
    }, [activeSearchValue, filters.search_input]);

    useEffect(() => {
        if (previousSearchDraftRef.current && !filters.search_input && activeSearchValue) {
            addToSearchHistory(activeSearchValue);
        }

        previousSearchDraftRef.current = filters.search_input;
    }, [activeSearchValue, filters.search_input]);

    useEffect(() => {
        if (!isActiveAccountReady) {
            return;
        }

        if (!hasRouteScopedFilters) {
            const nextFilters = {
                ...filters,
                order_ids: [],
                inventory_product_ids: [],
                inventory_stock_scope: '',
            };
            const targetPage = hasInitializedCurrentViewRef.current ? 1 : initialRestoredPageRef.current;
            const shouldRefreshSilently = Boolean(initialFastReturnState) && !hasInitializedCurrentViewRef.current;
            hasInitializedCurrentViewRef.current = true;

            if (filters.order_ids?.length || filters.inventory_product_ids?.length || filters.inventory_stock_scope) {
                setFilters(nextFilters);
                setTempFilters((prev) => (prev ? {
                    ...prev,
                    order_ids: [],
                    inventory_product_ids: [],
                    inventory_stock_scope: '',
                } : prev));
            }

            fetchOrders(targetPage, nextFilters, pagination.per_page, sortConfig, {
                silentRefresh: shouldRefreshSilently,
            });
        }
    }, [currentView, fetchOrders, filters, hasRouteScopedFilters, initialFastReturnState, isActiveAccountReady, pagination.per_page, sortConfig]);

    useEffect(() => {
        if (!hasLoadedOrdersOnce || !isActiveAccountReady || isReturnFollowupView || hasRouteScopedFilters) {
            return undefined;
        }

        const refreshWhenVisible = () => {
            const now = Date.now();
            if (now - orderListAutoRefreshLastRunRef.current < ORDER_LIST_AUTO_REFRESH_FOCUS_COOLDOWN_MS) {
                return;
            }

            refreshOrdersSilently();
        };
        const handleVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
                refreshWhenVisible();
            }
        };

        const intervalId = window.setInterval(refreshOrdersSilently, ORDER_LIST_AUTO_REFRESH_INTERVAL_MS);
        window.addEventListener('focus', refreshWhenVisible);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            window.clearInterval(intervalId);
            window.removeEventListener('focus', refreshWhenVisible);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [hasLoadedOrdersOnce, hasRouteScopedFilters, isActiveAccountReady, isReturnFollowupView, refreshOrdersSilently]);

    useEffect(() => {
        if (hasRouteScopedFilters) {
            return;
        }

        writePersistedOrderListState({
            view: currentView,
            filters,
            pagination,
        });
    }, [currentView, filters, hasRouteScopedFilters, pagination]);

    useEffect(() => {
        return () => {
            orderRequestAbortRef.current?.abort();
        };
    }, []);

    useEffect(() => {
        if (!routeOrderScope.focusOrderId) return undefined;
        if (!orders.some((order) => Number(order.id) === Number(routeOrderScope.focusOrderId))) return undefined;

        const timeoutId = window.setTimeout(() => {
            const targetRow = window.document.querySelector(`[data-order-row-id="${routeOrderScope.focusOrderId}"]`);
            targetRow?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 120);

        return () => window.clearTimeout(timeoutId);
    }, [orders, routeOrderScope.focusOrderId]);

    useEffect(() => {
        const handleClickOutside = (e) => {
            const clickedInsideFilterPortalControl = Boolean(
                e.target?.closest?.('[data-admin-multiselect-root]')
                || e.target?.closest?.('[data-admin-multiselect-dropdown]')
            );

            if (
                filterRef.current
                && !filterRef.current.contains(e.target)
                && !e.target.closest('[data-filter-btn]')
                && !clickedInsideFilterPortalControl
            ) {
                setShowFilters(false);
            }
            if (columnSettingsRef.current && !columnSettingsRef.current.contains(e.target) && !e.target.closest('[data-column-settings-btn]')) setShowColumnSettings(false);
            if (statusMenuRef.current && !statusMenuRef.current.contains(e.target) && !e.target.closest('[data-status-edit-btn]')) setStatusMenuOrderId(null);
            if (searchContainerRef.current && !searchContainerRef.current.contains(e.target)) setShowSearchHistory(false);
            if (!e.target.closest('[data-attr-dropdown]')) setOpenAttrId(null);
            if (SHIPPING_ALERTS_ENABLED && shippingAlertRef.current && !shippingAlertRef.current.contains(e.target) && !e.target.closest('[data-shipping-alert-btn]')) setShowShippingAlerts(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        const saved = localStorage.getItem(SHIPPING_SOUND_STORAGE_KEY);
        setShippingSoundSettings(saved ? JSON.parse(saved) : defaultSoundSettings);
    }, []);

    const markShippingAlertsSeen = useCallback((alertsToMark = shippingAlerts) => {
        const currentSeen = new Set(JSON.parse(localStorage.getItem(SHIPPING_ALERT_SEEN_STORAGE_KEY) || '[]'));
        alertsToMark.forEach((alert) => currentSeen.add(getAlertSignature(alert)));
        const seenList = Array.from(currentSeen).slice(-300);
        localStorage.setItem(SHIPPING_ALERT_SEEN_STORAGE_KEY, JSON.stringify(seenList));
        setShippingAlertUnread((current) => current.filter((alert) => !alertsToMark.some((item) => getAlertSignature(item) === getAlertSignature(alert))));
    }, [shippingAlerts]);

    const fetchShippingAlerts = useCallback(async () => {
        if (!SHIPPING_ALERTS_ENABLED) return;
        try {
            const response = await orderApi.getShippingAlerts({ per_page: 20 });
            const incomingAlerts = response.data?.data || [];
            const seen = new Set(JSON.parse(localStorage.getItem(SHIPPING_ALERT_SEEN_STORAGE_KEY) || '[]'));
            const unread = incomingAlerts.filter((alert) => !seen.has(getAlertSignature(alert)));

            setShippingAlerts(incomingAlerts);
            setShippingAlertUnread(unread);

            const previousSignatures = new Set(previousUnreadRef.current.map(getAlertSignature));
            const newUnread = unread.filter((alert) => !previousSignatures.has(getAlertSignature(alert)));
            if (newUnread.length > 0) {
                playShippingNotificationSound(shippingSoundSettings);
                setNotification({
                    type: 'error',
                    message: `${newUnread.length} đơn có cảnh báo vận chuyển mới.`,
                });
            }
            previousUnreadRef.current = unread;
        } catch (error) {
            console.error('Shipping alert polling failed', error);
        }
    }, [shippingSoundSettings]);

    useEffect(() => {
        if (!SHIPPING_ALERTS_ENABLED || !hasLoadedOrdersOnce) return;
        fetchShippingAlerts();
        const intervalId = window.setInterval(fetchShippingAlerts, 15000);
        return () => window.clearInterval(intervalId);
    }, [fetchShippingAlerts, hasLoadedOrdersOnce]);

    useEffect(() => {
        if (!dispatchModalOpen || !selectedCarrierCode) return;
        const activeCarrier = carrierMap.get(String(selectedCarrierCode));
        setSelectedWarehouseId((current) => {
            if (current) return current;
            return activeCarrier?.default_warehouse_id ? String(activeCarrier.default_warehouse_id) : '';
        });
    }, [carrierMap, dispatchModalOpen, selectedCarrierCode]);

    useEffect(() => {
        if (!dispatchModalOpen || !selectedCarrierCode || selectedIds.length === 0) return;

        const loadPreview = async () => {
            setDispatchPreviewLoading(true);
            try {
                const response = await orderApi.dispatchPreview({
                    order_ids: selectedIds,
                    carrier_code: selectedCarrierCode,
                    warehouse_id: selectedWarehouseId || null,
                });
                setDispatchPreview(response.data);
            } catch (error) {
                setDispatchPreview(null);
                setNotification({
                    type: 'error',
                    message: error.response?.data?.message || 'Không thể tải bản xem trước gửi vận chuyển.',
                });
            } finally {
                setDispatchPreviewLoading(false);
            }
        };

        loadPreview();
    }, [dispatchModalOpen, selectedCarrierCode, selectedIds, selectedWarehouseId]);

    const handleTempFilterChange = (e) => {
        const { name, value } = e.target;
        setTempFilters(prev => ({ ...prev, [name]: value }));
    };

    const handleTempStatusFilterChange = useCallback((nextStatuses) => {
        setTempFilters((prev) => (
            prev
                ? {
                    ...prev,
                    status: normalizeOrderListFilterValues(nextStatuses),
                }
                : prev
        ));
    }, []);

    const handleTempStatusFilterRemove = useCallback((statusCode) => {
        setTempFilters((prev) => (
            prev
                ? {
                    ...prev,
                    status: normalizeOrderListFilterValues(prev.status).filter(
                        (value) => String(value) !== String(statusCode)
                    ),
                }
                : prev
        ));
    }, []);

    const clearTempStatusFilters = useCallback(() => {
        handleTempStatusFilterChange([]);
    }, [handleTempStatusFilterChange]);

    const handleTempAttributeFilterChange = (attrId, value) => {
        setTempFilters(prev => {
            const current = (prev.attributes?.[attrId] || []);
            const currentArray = Array.isArray(current) ? current : (current ? [current] : []);
            const updated = currentArray.includes(value) ? currentArray.filter(v => v !== value) : [...currentArray, value];
            return { ...prev, attributes: { ...prev.attributes, [attrId]: updated } };
        });
    };

    const applyFilters = () => {
        const nextFilters = {
            ...tempFilters,
            status: normalizeOrderListFilterValues(tempFilters?.status),
            order_type: normalizeOrderTypeFilterValues(tempFilters?.order_type),
            search_terms: filters.search_terms,
            search_input: filters.search_input,
        };
        setFilters(nextFilters);
        setShowFilters(false);
        fetchOrders(1, nextFilters);
    };

    const removeFilter = (key, value = null) => {
        if (key === 'order_ids' || key === 'inventory_drilldown') {
            const nextFilters = removeOrderListFilterValue(filters, key);
            setFilters(nextFilters);
            setTempFilters((prev) => (prev ? removeOrderListFilterValue(prev, key) : prev));
            fetchOrders(1, nextFilters);
            if (key === 'order_ids' || hasRouteScopedFilters) {
                clearRouteOrderScopeFromUrl();
            }
            return;
        }

        setFilters(prev => {
            const nextFilters = removeOrderListFilterValue(prev, key, value);
            setTempFilters((current) => (current ? removeOrderListFilterValue(current, key, value) : current));
            fetchOrders(1, nextFilters);
            return nextFilters;
        });
    };

    const handleReset = () => {
        const rf = createDefaultOrderFilters();
        setFilters(rf);
        setTempFilters((prev) => (prev ? rf : prev));
        setSortConfig({ key: 'created_at', direction: 'desc', phase: 1 });
        setQuickSelectResult(null);
        clearPersistedOrderListState();
        localStorage.removeItem('order_list_search_current');
        fetchOrders(1, rf);
        if (hasRouteScopedFilters || routeOrderScope.reportScopeKey) {
            clearRouteOrderScopeFromUrl();
        }
    };

    const handleRefresh = () => {
        if (isReturnFollowupView) {
            setReturnFollowupRefreshKey((current) => current + 1);
            return;
        }

        fetchOrders(1, filters, pagination.per_page, sortConfig, { forceLoading: true });
    };

    const openImportCostRefreshModal = useCallback(() => {
        setImportCostRefreshModal({
            open: true,
            scope: filters.created_at_from || filters.created_at_to
                ? IMPORT_COST_REFRESH_SCOPE_RANGE
                : IMPORT_COST_REFRESH_SCOPE_ALL,
            date_from: filters.created_at_from || '',
            date_to: filters.created_at_to || '',
            product_scope: IMPORT_COST_REFRESH_PRODUCT_SCOPE_ALL,
            selected_products: [],
            submitting: false,
        });
    }, [filters.created_at_from, filters.created_at_to]);

    const closeImportCostRefreshModal = useCallback(() => {
        setImportCostRefreshModal((current) => (
            current.submitting
                ? current
                : { ...current, open: false }
        ));
    }, []);

    const handleImportCostRefreshScopeChange = useCallback((scope) => {
        setImportCostRefreshModal((current) => ({
            ...current,
            scope,
        }));
    }, []);

    const handleImportCostRefreshDateChange = useCallback((field, value) => {
        setImportCostRefreshModal((current) => ({
            ...current,
            [field]: value,
        }));
    }, []);

    const handleImportCostRefreshProductScopeChange = useCallback((productScope) => {
        setImportCostRefreshModal((current) => ({
            ...current,
            product_scope: productScope,
        }));
    }, []);

    const handleImportCostRefreshSelectedProductsChange = useCallback((selectedProducts) => {
        setImportCostRefreshModal((current) => ({
            ...current,
            selected_products: Array.isArray(selectedProducts) ? selectedProducts : [],
        }));
    }, []);

    const handleRefreshImportCosts = useCallback(async () => {
        if (importCostRefreshModal.submitting) return;

        const isDateRangeScope = importCostRefreshModal.scope === IMPORT_COST_REFRESH_SCOPE_RANGE;
        const isSelectedProductScope = importCostRefreshModal.product_scope === IMPORT_COST_REFRESH_PRODUCT_SCOPE_SELECTED;
        const selectedProductIds = Array.from(new Set(
            (Array.isArray(importCostRefreshModal.selected_products) ? importCostRefreshModal.selected_products : [])
                .map((product) => Number(product?.target_product_id ?? product?.id ?? 0))
                .filter((productId) => Number.isFinite(productId) && productId > 0)
        ));
        const payload = isDateRangeScope
            ? {
                date_from: importCostRefreshModal.date_from || undefined,
                date_to: importCostRefreshModal.date_to || undefined,
            }
            : { all_history: true };

        if (isDateRangeScope && !payload.date_from && !payload.date_to) {
            setNotification({
                type: 'error',
                message: 'Vui lòng chọn ít nhất một mốc ngày hoặc chuyển sang cập nhật toàn bộ lịch sử.',
            });
            return;
        }

        if (isSelectedProductScope && selectedProductIds.length === 0) {
            setNotification({
                type: 'error',
                message: 'Vui lÃ²ng chá»n Ã­t nháº¥t 1 sáº£n pháº©m cáº§n cáº­p nháº­t giÃ¡ nháº­p.',
            });
            return;
        }

        if (isSelectedProductScope) {
            payload.product_ids = selectedProductIds;
        }

        setImportCostRefreshModal((current) => ({
            ...current,
            submitting: true,
        }));

        try {
            const response = await orderApi.refreshImportCosts(payload);
            const result = response?.data || {};

            setNotification({
                type: (result.updated_orders || 0) > 0 ? 'success' : 'error',
                message: result.message
                    || `Đã cập nhật giá nhập cho ${(result.updated_orders || 0)} đơn, ${(result.updated_items || 0)} dòng sản phẩm.`,
            });

            setImportCostRefreshModal((current) => ({
                ...current,
                open: false,
                submitting: false,
            }));
            await fetchOrders(pagination.current_page || 1);
        } catch (error) {
            setImportCostRefreshModal((current) => ({
                ...current,
                submitting: false,
            }));
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể cập nhật giá nhập cho phạm vi đã chọn.',
            });
        }
    }, [fetchOrders, importCostRefreshModal, pagination.current_page]);

    const handleDispatchCarrierChange = (carrierCode) => {
        setSelectedCarrierCode(carrierCode);
        const nextCarrier = carrierMap.get(String(carrierCode));
        setSelectedWarehouseId(nextCarrier?.default_warehouse_id ? String(nextCarrier.default_warehouse_id) : '');
    };

    const openDispatchModal = async () => {
        if (!selectedIds.length) return;
        try {
            const carrierPromise = connectedCarriers.length
                ? Promise.resolve({ data: connectedCarriers })
                : orderApi.getConnectedCarriers();
            const [carrierResponse, warehouseResponse] = await Promise.all([
                carrierPromise,
                warehouseApi.getAll({ active_only: 1 }),
            ]);
            const carriers = carrierResponse.data || [];
            const warehouses = warehouseResponse.data || [];
            setConnectedCarriers(carriers);
            setDispatchWarehouses(warehouses);
            if (!carriers.length) {
                setNotification({ type: 'error', message: 'Chưa có đơn vị vận chuyển nào được kết nối API.' });
                return;
            }
            const fallbackCarrier = carriers.find((carrier) => carrier.carrier_code === selectedCarrierCode) || carriers[0];
            setSelectedCarrierCode(fallbackCarrier.carrier_code);
            setSelectedWarehouseId(fallbackCarrier.default_warehouse_id ? String(fallbackCarrier.default_warehouse_id) : '');
            setDispatchModalOpen(true);
        } catch (error) {
            setNotification({ type: 'error', message: error.response?.data?.message || 'Không thể tải danh sách đơn vị vận chuyển.' });
        }
    };

    const closeDispatchModal = () => {
        setDispatchModalOpen(false);
        setDispatchPreview(null);
        setDispatchPreviewLoading(false);
        setSelectedWarehouseId('');
    };

    const handleDispatchOrders = async () => {
        if (!selectedCarrierCode || !selectedIds.length) return;
        setDispatchSubmitting(true);
        try {
            const response = await orderApi.dispatch({
                order_ids: selectedIds,
                carrier_code: selectedCarrierCode,
                warehouse_id: selectedWarehouseId || null,
            });
            const { success_count = 0, failed_count = 0, results = [] } = response.data || {};
            const firstFailed = results.find((item) => item.success === false && item.message);
            setNotification({
                type: failed_count > 0 ? 'error' : 'success',
                message: `Đã gửi ${success_count} đơn sang vận chuyển${failed_count > 0 ? `, ${failed_count} đơn lỗi` : ''}.${firstFailed ? ` ${firstFailed.order_number}: ${firstFailed.message}` : ''}`,
            });
            setSelectedIds([]);
            closeDispatchModal();
            fetchOrders(pagination.current_page);
            fetchShippingAlerts();
        } catch (error) {
            setNotification({ type: 'error', message: error.response?.data?.message || 'Không thể gửi đơn sang đơn vị vận chuyển.' });
        } finally {
            setDispatchSubmitting(false);
        }
    };

    const handleCancelDispatchOrders = async () => {
        if (!selectedCancelDispatchState.canSubmit || cancelDispatchSubmitting) {
            if (selectedCancelDispatchState.invalidCount > 0) {
                setNotification({
                    type: 'error',
                    message: selectedCancelDispatchState.firstInvalidReason || 'Có đơn không hợp lệ để hủy gửi vận chuyển.',
                });
            }
            return;
        }

        const confirmMessage = selectedCancelDispatchState.validCount === 1
            ? 'Hủy gửi vận chuyển cho đơn đã chọn? Đơn sẽ về trạng thái "Đơn mới", xóa mã vận đơn hoặc thông tin gửi ngoài và gỡ liên kết vận chuyển hiện tại.'
            : `Hủy gửi vận chuyển cho ${selectedCancelDispatchState.validCount} đơn đã chọn? Các đơn sẽ được đưa về trạng thái "Đơn mới" và xóa thông tin gửi hiện tại.`;

        if (!window.confirm(confirmMessage)) {
            return;
        }

        setCancelDispatchSubmitting(true);

        try {
            const response = await orderApi.cancelDispatch({
                order_ids: selectedIds,
            });
            const {
                success_count: successCount = 0,
                failed_count: failedCount = 0,
                results = [],
            } = response.data || {};
            const failedResults = results.filter((item) => item.success === false);
            const failedIds = failedResults.map((item) => item.order_id);
            const firstFailed = failedResults.find((item) => item.message);

            setNotification({
                type: failedCount > 0 ? 'error' : 'success',
                message: `Đã hủy gửi vận chuyển ${successCount} đơn${failedCount > 0 ? `, ${failedCount} đơn lỗi` : ''}.${firstFailed ? ` ${firstFailed.order_number || `#${firstFailed.order_id}`}: ${firstFailed.message}` : ''}`,
            });

            if (successCount > 0) {
                fetchOrders(pagination.current_page);
                fetchShippingAlerts();
            }

            if (failedIds.length > 0) {
                setSelectedIds(failedIds);
                return;
            }

            setSelectedIds([]);
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể hủy gửi vận chuyển cho các đơn đã chọn.',
            });
        } finally {
            setCancelDispatchSubmitting(false);
        }
    };

    const handleQuickDispatchFieldChange = (orderId, field, value) => {
        const key = String(orderId);
        setQuickDispatchRows((previous) => ({
            ...previous,
            [key]: {
                ...(previous[key] || {}),
                [field]: field === 'shipping_cost'
                    ? formatWholeMoneyInput(value)
                    : value,
            },
        }));
    };

    const openQuickDispatchModal = async () => {
        if (!selectedIds.length) return;

        setQuickDispatchRows((previous) => buildQuickDispatchRows(selectedIds, previous));

        try {
            if (!manualCarrierOptions.length) {
                const response = await shipmentApi.getCarriers();
                setManualCarrierOptions(response.data || []);
            }
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể tải danh sách đơn vị vận chuyển gợi ý.',
            });
        } finally {
            setQuickDispatchModalOpen(true);
        }
    };

    const closeQuickDispatchModal = () => {
        setQuickDispatchModalOpen(false);
        setQuickDispatchSubmitting(false);
        setQuickDispatchRows({});
    };

    const handleQuickDispatchOrders = async () => {
        if (!quickDispatchEditableRows.length) return;

        const shipments = quickDispatchEditableRows.map((row) => ({
            order_id: row.id,
            dispatch_mode: normalizeQuickDispatchMode(row.mode),
            tracking_number: String(row.tracking_number || '').trim(),
            carrier_name: String(row.carrier_name || '').trim(),
            shipping_cost: parseWholeShippingCostInput(row.shipping_cost) ?? 0,
            external_delivery_type: String(row.outside_delivery_type || '').trim(),
            external_delivery_contact: String(row.outside_contact_name || '').trim(),
            external_note: String(row.outside_note || '').trim(),
        }));

        const invalidRow = quickDispatchEditableRows.find((row) => !isQuickDispatchRowValid(row));

        if (invalidRow) {
            setNotification({
                type: 'error',
                message: 'Vui lòng nhập đủ thông tin gửi nhanh hợp lệ cho từng đơn. Luồng Gửi ngoài cần hình thức gửi và phí ship; luồng qua đơn vị VC cần mã vận đơn, đơn vị vận chuyển và phí ship.',
            });
            return;
        }

        setQuickDispatchSubmitting(true);

        try {
            const response = await orderApi.quickDispatch({ shipments });
            const {
                success_count: successCount = 0,
                failed_count: failedCount = 0,
                results = [],
            } = response.data || {};
            const failedResults = results.filter((item) => item.success === false);
            const failedIds = failedResults.map((item) => item.order_id);
            const firstFailed = failedResults.find((item) => item.message);

            setNotification({
                type: failedCount > 0 ? 'error' : 'success',
                message: `Đã lưu gửi nhanh ${successCount} đơn${failedCount > 0 ? `, ${failedCount} đơn lỗi` : ''}.${firstFailed ? ` ${firstFailed.order_number || `#${firstFailed.order_id}`}: ${firstFailed.message}` : ''}`,
            });

            if (successCount > 0) {
                fetchOrders(pagination.current_page);
                fetchShippingAlerts();
            }

            if (failedIds.length > 0) {
                setSelectedIds(failedIds);
                setQuickDispatchRows((previous) => buildQuickDispatchRows(failedIds, previous));
                return;
            }

            setSelectedIds([]);
            closeQuickDispatchModal();
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể lưu gửi vận chuyển nhanh.',
            });
        } finally {
            setQuickDispatchSubmitting(false);
        }
    };

    const handleOpenShippingAlert = (alert) => {
        markShippingAlertsSeen([alert]);
        setShowShippingAlerts(false);
        const nextFilters = {
            ...filters,
            search_terms: parseKeywordTokens(alert.shipping_tracking_code || alert.order_number || activeSearchValue),
            search_input: '',
        };
        setFilters(nextFilters);
        fetchOrders(1, nextFilters);
    };

    const handleSort = (colId) => {
        let key = colId === 'customer' ? 'customer_name' : colId;
        const valid = ['id', 'order_number', 'customer_name', 'created_at', 'total_price', 'cost_total', 'shipping_fee', 'status'];
        if (!valid.includes(key)) return;
        let ns;
        if (sortConfig.key !== key) ns = { key, direction: 'desc', phase: 1 };
        else {
            const np = ((sortConfig.phase || 1) % 3) + 1;
            if (np === 3) ns = { key: 'created_at', direction: 'desc', phase: 1 };
            else ns = { key, direction: np === 2 ? 'asc' : 'desc', phase: np };
        }
        setSortConfig(ns);
        localStorage.setItem('order_list_sort', JSON.stringify(ns));
        fetchOrders(1, filters, pagination.per_page, ns);
    };

    const handleQuickStatusUpdate = async (id, s) => {
        try {
            const response = await updateOrderStatusWithExportSlipPrompt(id, {
                status: s,
                allow_shipping_override: true,
                reason: 'Cập nhật từ bảng quản lý đơn hàng',
            });
            await fetchOrders(pagination.current_page || 1, filters, pagination.per_page, sortConfig);
            setStatusMenuOrderId(null);
            const slipNumber = response?.data?.auto_export_slip?.document_number;
            setNotification({
                type: 'success',
                message: slipNumber
                    ? `Đã cập nhật trạng thái và tạo phiếu xuất ${slipNumber}.`
                    : 'Đã cập nhật trạng thái đơn hàng.',
            });
        } catch (e) {
            console.error("Status update error", e);
            const errorMsg = e.response?.data?.message || 'Lỗi cập nhật trạng thái.';
            setNotification({ type: 'error', message: errorMsg });
        }
    };

    const handleBulkPrint = () => {
        if (!selectedIds.length || printingOrders || printConfirmState.open) return;

        setPrintTemplateState({
            open: true,
            ids: [...selectedIds],
        });
    };

    const closePrintTemplateModal = useCallback(() => {
        if (printingOrders) return;

        setPrintTemplateState({
            open: false,
            ids: [],
        });
    }, [printingOrders]);

    const handleBulkPrintWithTemplate = async (template = DEFAULT_ORDER_PRINT_TEMPLATE) => {
        if (printingOrders || printConfirmState.open) return;

        const ids = printTemplateState.ids.length
            ? [...printTemplateState.ids]
            : [...selectedIds];

        if (!ids.length) return;

        try {
            setPrintingOrders(true);
            setPrintTemplateState((state) => ({
                ...state,
                open: false,
            }));

            const response = await orderApi.getPrintData(ids);
            const printableOrders = response?.data?.data || [];
            const printableIds = printableOrders
                .map((order) => Number(order?.id))
                .filter((value) => Number.isInteger(value) && value > 0);

            if (!printableOrders.length || !printableIds.length) {
                throw new Error('Không có đơn hàng hợp lệ để in.');
            }

            const printSession = await printOrders(printableOrders, {
                ownerWindow: window,
                template,
            });
            setPrintConfirmState({
                open: true,
                ids: printableIds,
                printableCount: printableOrders.length,
                submitting: false,
                session: printSession,
                template,
                sourceHistoryId: null,
            });
        } catch (error) {
            console.error('Print orders error', error);
            setNotification({
                type: 'error',
                message: error.response?.data?.message || error.message || 'Không thể chuẩn bị bản in. Vui lòng thử lại.',
            });
        } finally {
            setPrintingOrders(false);
        }
    };

    const handleHistoryReprint = async (batch) => {
        if (printingOrders || printConfirmState.open) return;
        setPrintingOrders(true);
        try {
            const printSession = await printOrders(batch.orders, {
                ownerWindow: window,
                template: batch.template,
            });
            setPrintHistoryOpen(false);
            setPrintConfirmState({
                open: true,
                ids: batch.orders.map((order) => Number(order.id)).filter((id) => id > 0),
                printableCount: batch.orders.length,
                submitting: false,
                session: printSession,
                template: batch.template,
                sourceHistoryId: batch.id,
            });
        } finally {
            setPrintingOrders(false);
        }
    };

    const handleViewHistoryOrders = (ids) => {
        const nextFilters = createDefaultOrderFilters('', ids);
        setFilters(nextFilters);
        setTempFilters(nextFilters);
        setSelectedIds([]);
        setPrintHistoryOpen(false);
        fetchOrders(1, nextFilters);
    };

    const handleBulkExportPdf = async () => {
        if (!selectedIds.length || exportingPdf) return;

        const ids = [...selectedIds];

        try {
            setExportingPdf(true);

            const response = await orderApi.getPrintData(ids);
            const printableOrders = response?.data?.data || [];

            if (!printableOrders.length) {
                throw new Error('Không có đơn hàng hợp lệ để xuất PDF.');
            }

            const filename = printableOrders.length === 1
                ? `don-hang-${printableOrders[0].order_number || ids[0]}.pdf`
                : `don-hang-${printableOrders.length}-orders.pdf`;

            await exportOrderPdf(printableOrders, filename);

            // Mark as printed and refresh
            try {
                await orderApi.markPrinted(ids, { template: 'customer' });
                await fetchOrders(pagination.current_page || 1, filters, pagination.per_page, sortConfig);
                setSelectedIds([]);
            } catch (markError) {
                console.error('Failed to mark as printed after PDF export', markError);
            }
        } catch (error) {
            console.error('Export PDF error', error);
            setNotification({
                type: 'error',
                message: error.message || 'Không thể xuất PDF. Vui lòng thử lại.',
            });
        } finally {
            setExportingPdf(false);
        }
    };

    const handleExportViettelPost = async () => {
        if (!selectedIds.length || vtpExporting) return;
        const ids = [...selectedIds];
        const goodsName = vtpGoodsName.trim() || 'Gốm sứ dễ vỡ';
        try {
            setVtpExporting(true);
            const response = await orderApi.exportViettelPost(ids, goodsName, vtpReinforceGoods);
            const blob = new Blob([response.data], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `VTP_don_hang_${ids.length}_don_${new Date().toLocaleDateString('vi-VN').replace(/\//g, '_')}.xlsx`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            setVtpExportOpen(false);
            setNotification({ type: 'success', message: `Đã xuất Excel ${ids.length} đơn hàng và chuyển trạng thái sang "Đã tạo đơn" thành công!` });
            fetchOrders();
        } catch (error) {
            setNotification({ type: 'error', message: error?.response?.data?.message || error.message || 'Không thể xuất Excel Viettel Post.' });
        } finally {
            setVtpExporting(false);
        }
    };

    const pushWarehousePickingBackGuardHistoryState = useCallback(() => {
        if (typeof window === 'undefined') return;

        const currentState = window.history.state && typeof window.history.state === 'object'
            ? window.history.state
            : {};

        window.history.pushState(
            { ...currentState, [WAREHOUSE_PICKING_REPLACEMENT_HISTORY_KEY]: true },
            '',
            window.location.href
        );
        warehousePickingBackGuardActiveRef.current = true;
        warehousePickingBackGuardBypassRef.current = false;
    }, []);

    const clearWarehousePickingBackGuardHistory = useCallback(() => {
        if (typeof window === 'undefined') {
            warehousePickingBackGuardActiveRef.current = false;
            return;
        }

        if (warehousePickingBackGuardHandlingPopRef.current || !warehousePickingBackGuardActiveRef.current) {
            warehousePickingBackGuardActiveRef.current = false;
            return;
        }

        const currentState = window.history.state && typeof window.history.state === 'object'
            ? window.history.state
            : {};

        warehousePickingBackGuardActiveRef.current = false;
        if (!currentState[WAREHOUSE_PICKING_REPLACEMENT_HISTORY_KEY]) return;

        warehousePickingBackGuardBypassRef.current = true;
        window.history.back();
        window.setTimeout(() => {
            warehousePickingBackGuardBypassRef.current = false;
        }, 0);
    }, []);

    const resetWarehousePickingReplacementModal = useCallback(() => {
        setWarehousePickingReplacementOpen(false);
        setWarehousePickingReplacementOrders([]);
        setWarehousePickingReplacementRows([]);
        setWarehousePickingReplacementSearch('');
        setWarehousePickingReplacementLoading(false);
        setWarehousePickingReplacementSaving(false);
        setWarehousePickingCategoryGroupUndo({ id: '', rows: [] });
        setWarehousePickingDeclarationPrompt(EMPTY_WAREHOUSE_PICKING_DECLARATION_PROMPT);
        setWarehousePickingLeavePromptOpen(false);
        warehousePickingDeclarationDismissedRef.current.clear();
        warehousePickingShouldPromptBackRef.current = false;
        clearWarehousePickingBackGuardHistory();
    }, [clearWarehousePickingBackGuardHistory]);

    const closeWarehousePickingReplacementModal = useCallback(() => {
        if (warehousePickingReplacementSaving) return;
        resetWarehousePickingReplacementModal();
    }, [resetWarehousePickingReplacementModal, warehousePickingReplacementSaving]);

    const openWarehousePickingReplacementModal = useCallback(async (targetOrderIds = null) => {
        const orderIdsForPicking = Array.isArray(targetOrderIds)
            ? targetOrderIds.filter(Boolean)
            : selectedIds;

        if (!orderIdsForPicking.length) {
            setNotification({ type: 'error', message: 'Chọn ít nhất 1 đơn để đổi khi nhặt hàng.' });
            return;
        }

        setWarehousePickingReplacementOpen(true);
        setWarehousePickingReplacementLoading(true);
        setWarehousePickingReplacementSaving(false);
        setWarehousePickingReplacementOrders([]);
        setWarehousePickingReplacementRows([]);
        setWarehousePickingReplacementSearch('');
        setWarehousePickingCategoryGroupUndo({ id: '', rows: [] });
        setWarehousePickingDeclarationPrompt(EMPTY_WAREHOUSE_PICKING_DECLARATION_PROMPT);
        warehousePickingDeclarationDismissedRef.current.clear();

        try {
            const responses = await Promise.all(orderIdsForPicking.map((id) => orderApi.getOne(id)));
            const detailOrders = responses
                .map((response) => response?.data)
                .filter(Boolean);
            const rows = await buildWarehousePickingRowsForOrders(detailOrders);

            setWarehousePickingReplacementOrders(detailOrders);
            setWarehousePickingReplacementRows(rows);
        } catch (error) {
            console.error('Open warehouse picking replacement modal error', error);
            resetWarehousePickingReplacementModal();
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể tải bảng đổi khi nhặt hàng.',
            });
        } finally {
            setWarehousePickingReplacementLoading(false);
        }
    }, [resetWarehousePickingReplacementModal, selectedIds]);

    useEffect(() => {
        warehousePickingShouldPromptBackRef.current = warehousePickingReplacementOpen
            && !warehousePickingReplacementSaving
            && warehousePickingChangedCount > 0;
    }, [warehousePickingChangedCount, warehousePickingReplacementOpen, warehousePickingReplacementSaving]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;

        if (
            warehousePickingReplacementOpen
            && !warehousePickingBackGuardActiveRef.current
            && !warehousePickingBackGuardBypassRef.current
        ) {
            pushWarehousePickingBackGuardHistoryState();
        }

        return undefined;
    }, [pushWarehousePickingBackGuardHistoryState, warehousePickingReplacementOpen]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;

        const handleWarehousePickingBack = () => {
            if (warehousePickingBackGuardBypassRef.current || !warehousePickingBackGuardActiveRef.current) {
                return;
            }

            if (warehousePickingShouldPromptBackRef.current) {
                pushWarehousePickingBackGuardHistoryState();
                setWarehousePickingLeavePromptOpen(true);
                return;
            }

            warehousePickingBackGuardHandlingPopRef.current = true;
            resetWarehousePickingReplacementModal();
            warehousePickingBackGuardHandlingPopRef.current = false;
        };

        window.addEventListener('popstate', handleWarehousePickingBack);
        return () => window.removeEventListener('popstate', handleWarehousePickingBack);
    }, [pushWarehousePickingBackGuardHistoryState, resetWarehousePickingReplacementModal]);

    const dismissWarehousePickingDeclarationPrompt = useCallback(() => {
        setWarehousePickingDeclarationPrompt((current) => {
            if (current.submitting) return current;
            const askKeys = Array.isArray(current.pairs) && current.pairs.length > 0
                ? current.pairs.map((pair) => pair?.askKey).filter(Boolean)
                : [current.askKey].filter(Boolean);
            askKeys.forEach((askKey) => warehousePickingDeclarationDismissedRef.current.add(askKey));

            return EMPTY_WAREHOUSE_PICKING_DECLARATION_PROMPT;
        });
    }, []);

    const markWarehousePickingCandidatesAsDeclared = useCallback((groupPayload, source, candidate) => {
        const groupId = Number(groupPayload?.id || candidate?.replacement_group_id || 0) || null;
        const groupItems = Array.isArray(groupPayload?.items) ? groupPayload.items : [];
        const declaredCandidates = mergeWarehousePickingCandidates(
            groupItems.map((entry) => ({
                ...entry,
                is_declared_replacement: true,
                replacement_group_id: Number(entry?.replacement_group_id || groupId || 0) || entry?.replacement_group_id || groupId,
            })),
            candidate ? [{
                ...candidate,
                is_declared_replacement: true,
                replacement_group_id: groupId || candidate?.replacement_group_id,
            }] : []
        );
        const declaredKeys = new Set(declaredCandidates.map((entry) => entry.key).filter(Boolean));
        const sourceKey = getWarehousePickingCandidateKey(source);
        const candidateKey = getWarehousePickingCandidateKey(candidate);

        setWarehousePickingReplacementRows((currentRows) => currentRows.map((row) => {
            const selectedKey = row?.selected_key || getWarehousePickingSelectedCandidate(row)?.key;
            const isTouchedRow = row?.original_key === sourceKey
                || declaredKeys.has(row?.original_key)
                || selectedKey === candidateKey
                || declaredKeys.has(selectedKey);

            if (!isTouchedRow) return row;

            const candidates = mergeWarehousePickingCandidates(row.candidates || [], declaredCandidates)
                .map((entry) => {
                    if (!declaredKeys.has(entry.key)) return entry;

                    return {
                        ...entry,
                        is_history_candidate: false,
                        is_declared_replacement: true,
                        replacement_group_id: entry.replacement_group_id || groupId,
                    };
                });

            return {
                ...row,
                candidates,
            };
        }));
    }, []);

    const handleWarehousePickingReplacementSelect = useCallback((rowId, candidateOrKey) => {
        const candidate = candidateOrKey && typeof candidateOrKey === 'object'
            ? normalizeWarehousePickingCandidate(candidateOrKey)
            : null;
        const candidateKey = candidate?.key || String(candidateOrKey || '').trim();

        if (!candidateKey) return;

        const sourceRow = warehousePickingReplacementRows.find((row) => row.row_id === rowId);
        const nextCandidates = sourceRow && candidate
            ? mergeWarehousePickingCandidates(sourceRow.candidates || [], [candidate])
            : (sourceRow?.candidates || []);
        const selectedCandidate = candidate || nextCandidates.find((entry) => entry.key === candidateKey);
        const rowForPrompt = sourceRow
            ? {
                ...sourceRow,
                candidates: nextCandidates,
                selected_key: candidateKey,
            }
            : null;

        setWarehousePickingReplacementRows((currentRows) => currentRows.map((row) => (
            row.row_id !== rowId
                ? row
                : {
                    ...row,
                    candidates: candidate
                        ? mergeWarehousePickingCandidates(row.candidates || [], [candidate])
                        : row.candidates,
                    selected_key: candidateKey,
                }
        )));

        if (rowForPrompt && selectedCandidate && shouldAskToDeclareWarehousePickingCandidate(
            rowForPrompt,
            selectedCandidate,
            warehousePickingDeclarationDismissedRef.current
        )) {
            const askKey = getWarehousePickingDeclarationAskKey(rowForPrompt, selectedCandidate);
            setWarehousePickingDeclarationPrompt({
                open: true,
                rowId,
                source: rowForPrompt.original,
                candidate: selectedCandidate,
                askKey,
                pairs: [{
                    rowId,
                    lineNumber: rowForPrompt.line_number,
                    source: rowForPrompt.original,
                    candidate: selectedCandidate,
                    askKey,
                }],
                submitting: false,
            });
        }
    }, [warehousePickingReplacementRows]);

    const handleConfirmWarehousePickingDeclaration = useCallback(async () => {
        const prompt = warehousePickingDeclarationPrompt;
        if (!prompt.open || prompt.submitting) return;

        const promptPairs = (Array.isArray(prompt.pairs) && prompt.pairs.length > 0
            ? prompt.pairs
            : [{
                rowId: prompt.rowId,
                source: prompt.source,
                candidate: prompt.candidate,
                askKey: prompt.askKey,
            }]
        ).filter((pair) => pair?.source && pair?.candidate);
        const validPairs = promptPairs
            .map((pair) => ({
                ...pair,
                sourceSku: String(pair.source?.sku || '').trim(),
                candidateSku: String(pair.candidate?.sku || '').trim(),
            }))
            .filter((pair) => (
                pair.sourceSku
                && pair.candidateSku
                && normalizeWarehouseReplacementText(pair.sourceSku) !== normalizeWarehouseReplacementText(pair.candidateSku)
            ));

        if (validPairs.length === 0) {
            setNotification({ type: 'error', message: 'Thiếu mã sản phẩm nên chưa thêm được vào mã thay thế.' });
            dismissWarehousePickingDeclarationPrompt();
            return;
        }

        setWarehousePickingDeclarationPrompt((current) => (
            current.askKey === prompt.askKey ? { ...current, submitting: true } : current
        ));

        try {
            const savedPairs = [];
            let failedCount = 0;

            for (const pair of validPairs) {
                try {
                    const response = await productReplacementApi.create({
                        skus: [pair.sourceSku, pair.candidateSku],
                        name: `Thay thế ${pair.sourceSku}`,
                        notes: 'Tự thêm từ đổi khi nhặt hàng',
                    });
                    savedPairs.push({
                        ...pair,
                        groupPayload: response.data?.data || {},
                    });
                } catch (error) {
                    failedCount += 1;
                    console.error('Create replacement from warehouse picking error', error);
                }
            }

            if (savedPairs.length === 0) {
                setWarehousePickingDeclarationPrompt((current) => (
                    current.askKey === prompt.askKey ? { ...current, submitting: false } : current
                ));
                setNotification({ type: 'error', message: 'Không thể thêm vào bảng mã thay thế.' });
                return;
            }

            savedPairs.forEach((pair) => {
                markWarehousePickingCandidatesAsDeclared(pair.groupPayload, pair.source, pair.candidate);
                if (pair.askKey) {
                    warehousePickingDeclarationDismissedRef.current.add(pair.askKey);
                }
            });
            setWarehousePickingReplacementRows((currentRows) => (
                mergeWarehousePickingHistoryPairsIntoRows(currentRows, savedPairs, { persist: true })
            ));
            setWarehousePickingDeclarationPrompt(EMPTY_WAREHOUSE_PICKING_DECLARATION_PROMPT);
            setNotification({
                type: failedCount > 0 ? 'warning' : 'success',
                message: failedCount > 0
                    ? `Đã thêm ${formatNumber(savedPairs.length)} mã thay thế, ${formatNumber(failedCount)} mã chưa thêm được.`
                    : `Đã thêm ${formatNumber(savedPairs.length)} mã vào bảng mã thay thế.`,
            });
        } catch (error) {
            console.error('Create replacement from warehouse picking error', error);
            setWarehousePickingDeclarationPrompt((current) => (
                current.askKey === prompt.askKey ? { ...current, submitting: false } : current
            ));
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể thêm vào bảng mã thay thế.',
            });
        }
    }, [
        dismissWarehousePickingDeclarationPrompt,
        markWarehousePickingCandidatesAsDeclared,
        warehousePickingDeclarationPrompt,
    ]);

    const handleSubmitWarehousePickingReplacements = useCallback(async (rowsOverride = null) => {
        if (warehousePickingReplacementSaving || warehousePickingReplacementLoading || !warehousePickingReplacementOrders.length) {
            return;
        }

        setWarehousePickingReplacementSaving(true);

        try {
            const rowsForSave = Array.isArray(rowsOverride) ? rowsOverride : warehousePickingReplacementRows;
            const rowsByOrderId = rowsForSave.reduce((map, row) => {
                const orderKey = String(row.order_id);
                const itemKey = row.item_id ? `item:${row.item_id}` : `index:${row.item_index}`;
                if (!map.has(orderKey)) map.set(orderKey, new Map());
                map.get(orderKey).set(itemKey, row);
                return map;
            }, new Map());

            await Promise.all(warehousePickingReplacementOrders.map(async (order) => {
                const itemRows = rowsByOrderId.get(String(order.id)) || new Map();
                const items = (Array.isArray(order.items) ? order.items : [])
                    .map((item, index) => {
                        const itemKey = item?.id ? `item:${item.id}` : `index:${index}`;
                        const row = itemRows.get(itemKey);
                        const fallbackOriginal = buildWarehousePickingOriginalCandidate(item);
                        const resolvedRow = row || {
                            original: fallbackOriginal,
                            original_key: fallbackOriginal?.key,
                            selected_key: fallbackOriginal?.key,
                            candidates: fallbackOriginal ? [fallbackOriginal] : [],
                        };

                        return buildWarehousePickingOrderItemPayload(item, resolvedRow, index);
                    })
                    .filter((item) => item.product_id && item.quantity > 0);

                await orderApi.update(order.id, {
                    order_type: order.order_type || ORDER_TYPE_STANDARD,
                    region_type: order.district ? 'old' : 'new',
                    items,
                });
            }));

            persistWarehousePickingHistoryFromRows(rowsForSave);

            const orderCount = warehousePickingReplacementOrders.length;
            resetWarehousePickingReplacementModal();
            await fetchOrders(pagination.current_page || 1, filters, pagination.per_page, sortConfig);
            setNotification({
                type: 'success',
                message: `Đã áp dụng đổi khi nhặt hàng cho ${formatNumber(orderCount)} đơn.`,
            });
        } catch (error) {
            console.error('Save warehouse picking replacements error', error);
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể lưu đổi khi nhặt hàng.',
            });
        } finally {
            setWarehousePickingReplacementSaving(false);
        }
    }, [
        fetchOrders,
        filters,
        pagination.current_page,
        pagination.per_page,
        resetWarehousePickingReplacementModal,
        sortConfig,
        warehousePickingReplacementLoading,
        warehousePickingReplacementOrders,
        warehousePickingReplacementRows,
        warehousePickingReplacementSaving,
    ]);

    const handleSubmitWarehousePickingCategoryGroupReplacements = useCallback((previewRows = []) => {
        const rowsToApply = (Array.isArray(previewRows) ? previewRows : [])
            .filter((row) => row?.rowId && row?.replacementCandidate);

        if (rowsToApply.length === 0) {
            setNotification({ type: 'error', message: 'Chưa có dòng nào đủ điều kiện đổi nhóm.' });
            return;
        }

        const currentRowById = new Map(
            warehousePickingReplacementRows.map((row) => [row.row_id, row])
        );
        const appliedPairs = rowsToApply
            .map((previewRow) => {
                const currentRow = currentRowById.get(previewRow.rowId);
                const replacementCandidate = normalizeWarehousePickingCandidate(previewRow.replacementCandidate, {
                    is_manual_search_result: true,
                });
                const currentCandidate = getWarehousePickingSelectedCandidate(currentRow);

                if (!currentRow || !replacementCandidate?.key) {
                    return null;
                }

                return {
                    rowId: currentRow.row_id,
                    lineNumber: currentRow.line_number,
                    orderNumber: currentRow.order_number,
                    row: currentRow,
                    source: currentRow.original,
                    candidate: replacementCandidate,
                    currentCandidate,
                    isChanged: replacementCandidate.key !== currentCandidate?.key,
                };
            })
            .filter(Boolean);
        const undoRows = appliedPairs
            .filter((pair) => pair.isChanged)
            .map((pair) => ({
                batchId: `warehouse-category-group-undo-${Date.now()}`,
                rowId: pair.rowId,
                lineNumber: pair.lineNumber,
                orderNumber: pair.orderNumber,
                fromName: getWarehousePickingCandidateLabel(pair.currentCandidate || pair.row.original),
                toName: getWarehousePickingCandidateLabel(pair.candidate),
                row: cloneWarehousePickingReplacementRowSnapshot(pair.row),
            }));

        if (undoRows.length === 0) {
            setNotification({ type: 'error', message: 'Các dòng tìm được chưa tạo thay đổi mới trong bảng.' });
            return;
        }

        const nextRows = applyWarehousePickingCategoryGroupPreviewRows(warehousePickingReplacementRows, rowsToApply);
        const nextRowsWithHistory = mergeWarehousePickingHistoryPairsIntoRows(nextRows, appliedPairs);
        const nextRowById = new Map(nextRowsWithHistory.map((row) => [row.row_id, row]));
        const declarationPairs = Array.from(new Map(
            appliedPairs
                .map((pair) => {
                    const rowForPrompt = nextRowById.get(pair.rowId) || pair.row;
                    if (!shouldAskToDeclareWarehousePickingCandidate(
                        rowForPrompt,
                        pair.candidate,
                        warehousePickingDeclarationDismissedRef.current
                    )) {
                        return null;
                    }

                    const askKey = getWarehousePickingDeclarationAskKey(rowForPrompt, pair.candidate);

                    return [askKey, {
                        rowId: pair.rowId,
                        lineNumber: pair.lineNumber,
                        orderNumber: pair.orderNumber,
                        source: rowForPrompt.original,
                        candidate: pair.candidate,
                        askKey,
                    }];
                })
                .filter((entry) => entry?.[0])
        ).values());

        setWarehousePickingReplacementRows(nextRowsWithHistory);
        setWarehousePickingCategoryGroupUndo({
            id: `warehouse-category-group-undo-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            rows: undoRows,
        });
        if (declarationPairs.length > 0) {
            setWarehousePickingDeclarationPrompt({
                open: true,
                rowId: declarationPairs[0].rowId,
                source: declarationPairs[0].source,
                candidate: declarationPairs[0].candidate,
                askKey: declarationPairs[0].askKey,
                pairs: declarationPairs,
                submitting: false,
            });
        }
        setNotification({
            type: 'success',
            message: declarationPairs.length > 0
                ? `Đã áp dụng đổi nhóm ${formatNumber(undoRows.length)} dòng. Có ${formatNumber(declarationPairs.length)} mã chưa khai báo, hãy chọn có lưu vào mã thay thế không.`
                : `Đã áp dụng đổi nhóm ${formatNumber(undoRows.length)} dòng trong bảng. Kiểm tra rồi bấm Áp dụng vào đơn.`,
        });
    }, [
        warehousePickingReplacementRows,
    ]);

    const restoreWarehousePickingCategoryGroupRows = useCallback((rowIds = []) => {
        const requestedRowIds = new Set(
            (Array.isArray(rowIds) ? rowIds : [])
                .map((rowId) => String(rowId || '').trim())
                .filter(Boolean)
        );
        const undoRows = (Array.isArray(warehousePickingCategoryGroupUndo.rows) ? warehousePickingCategoryGroupUndo.rows : [])
            .filter((entry) => requestedRowIds.size === 0 || requestedRowIds.has(String(entry?.rowId || '').trim()));

        if (undoRows.length === 0) {
            setNotification({ type: 'error', message: 'Không còn dòng đổi nhóm nào để hoàn tác.' });
            return;
        }

        const restoreByRowId = new Map(
            undoRows
                .map((entry) => [String(entry?.rowId || '').trim(), cloneWarehousePickingReplacementRowSnapshot(entry?.row || {})])
                .filter(([rowId, row]) => rowId && row?.row_id)
        );

        if (restoreByRowId.size === 0) {
            setNotification({ type: 'error', message: 'Không khôi phục được dòng vừa đổi nhóm.' });
            return;
        }

        setWarehousePickingReplacementRows((currentRows) => (
            currentRows.map((row) => {
                const rowId = String(row?.row_id || '').trim();
                return restoreByRowId.has(rowId)
                    ? cloneWarehousePickingReplacementRowSnapshot(restoreByRowId.get(rowId))
                    : row;
            })
        ));

        const restoredRowIds = new Set(Array.from(restoreByRowId.keys()));
        setWarehousePickingCategoryGroupUndo((current) => {
            const remainingRows = (Array.isArray(current.rows) ? current.rows : []).filter(
                (entry) => !restoredRowIds.has(String(entry?.rowId || '').trim())
            );

            return remainingRows.length > 0
                ? { ...current, rows: remainingRows }
                : { id: '', rows: [] };
        });
        setNotification({
            type: 'success',
            message: `Đã hoàn tác ${formatNumber(restoreByRowId.size)} dòng đổi nhóm.`,
        });
    }, [warehousePickingCategoryGroupUndo.rows]);

    const handleRestoreAllWarehousePickingCategoryGroupRows = useCallback(() => {
        restoreWarehousePickingCategoryGroupRows();
    }, [restoreWarehousePickingCategoryGroupRows]);

    const handleRestoreOneWarehousePickingCategoryGroupRow = useCallback((rowId) => {
        restoreWarehousePickingCategoryGroupRows([rowId]);
    }, [restoreWarehousePickingCategoryGroupRows]);

    const handleWarehousePickingLeaveStay = useCallback(() => {
        if (warehousePickingReplacementSaving) return;
        setWarehousePickingLeavePromptOpen(false);
    }, [warehousePickingReplacementSaving]);

    const handleWarehousePickingLeaveDiscard = useCallback(() => {
        if (warehousePickingReplacementSaving) return;
        resetWarehousePickingReplacementModal();
    }, [resetWarehousePickingReplacementModal, warehousePickingReplacementSaving]);

    const handleWarehousePickingLeaveSave = useCallback(() => {
        if (warehousePickingReplacementSaving) return;
        setWarehousePickingLeavePromptOpen(false);
        handleSubmitWarehousePickingReplacements();
    }, [handleSubmitWarehousePickingReplacements, warehousePickingReplacementSaving]);

    const closePrintConfirmation = useCallback(() => {
        closePrintSession(printConfirmState.session);
        setPrintConfirmState((prev) => ({
            ...prev,
            open: false,
            ids: [],
            printableCount: 0,
            submitting: false,
            session: null,
            template: DEFAULT_ORDER_PRINT_TEMPLATE,
            sourceHistoryId: null,
        }));
    }, [printConfirmState.session]);

    const handleConfirmPrinted = useCallback(async () => {
        const ids = [...printConfirmState.ids];
        if (!ids.length || printConfirmState.submitting) return;

        try {
            setPrintConfirmState((prev) => ({ ...prev, submitting: true }));

            const markResponse = await orderApi.markPrinted(ids, {
                template: printConfirmState.template,
                source_history_id: printConfirmState.sourceHistoryId,
            });
            const markSummary = markResponse?.data || {};
            const recordedCount = Number(markSummary.recorded_count || 0);
            const updatedCount = Number(markSummary.updated_count || 0);
            const preservedCount = Number(markSummary.preserved_count || 0);
            const ignoredCount = Number(markSummary.ignored_count || 0);
            const printCounts = markSummary.print_counts || {};
            const messageParts = [`Đã ghi nhận in ${recordedCount || ids.length} đơn`];

            if (updatedCount > 0) {
                messageParts.push(`${updatedCount} đơn chuyển sang "Đã in"`);
            }

            if (preservedCount > 0) {
                messageParts.push(`${preservedCount} đơn giữ nguyên trạng thái hiện tại`);
            }

            if (ignoredCount > 0) {
                messageParts.push(`${ignoredCount} đơn nháp hoặc đơn mẫu vẫn giữ nguyên trạng thái`);
            }

            if (ids.length === 1) {
                const singleOrderPrintLabel = formatPrintCountLabel(printCounts[String(ids[0])]);
                if (singleOrderPrintLabel) {
                    messageParts.push(singleOrderPrintLabel);
                }
            }

            await fetchOrders(pagination.current_page || 1, filters, pagination.per_page, sortConfig);
            setSelectedIds([]);
            closePrintConfirmation();
            setNotification({ type: 'success', message: messageParts.join('. ') });
        } catch (error) {
            console.error('Confirm print orders error', error);
            setPrintConfirmState((prev) => ({ ...prev, submitting: false }));
            setNotification({
                type: 'error',
                message: error.response?.data?.message || error.message || 'Không thể ghi nhận trạng thái in đơn hàng.',
            });
        }
    }, [closePrintConfirmation, fetchOrders, filters, pagination.current_page, pagination.per_page, printConfirmState.ids, printConfirmState.submitting, printConfirmState.template, printConfirmState.sourceHistoryId, sortConfig]);

    const currentListUrl = useMemo(() => `${location.pathname}${location.search}`, [location.pathname, location.search]);
    const persistCurrentOrderListState = useCallback((overrides = {}) => {
        if (hasRouteScopedFilters) {
            return;
        }

        writePersistedOrderListState({
            view: currentView,
            filters: overrides.filters || filters,
            pagination: overrides.pagination || pagination,
        });
    }, [currentView, filters, hasRouteScopedFilters, pagination]);

    const navigateToListView = useCallback((nextView = 'main') => {
        navigate(buildOrderListUrl(nextView));
    }, [navigate]);

    const openWarehouseSequenceManager = useCallback(() => {
        persistCurrentOrderListState();
        navigate('/admin/inventory/vi-tri-ke?sequence=1');
    }, [navigate, persistCurrentOrderListState]);

    const clearRouteOrderScopeFromUrl = useCallback(() => {
        const params = new URLSearchParams(location.search);
        params.delete('order_ids');
        params.delete('focus_order_id');
        params.delete('batch_return_document_number');
        params.delete('report_scope_key');
        params.delete('inventory_product_ids');
        params.delete('inventory_stock_scope');
        removeOrderReportDrilldownScope(routeOrderScope.reportScopeKey);
        const nextSearch = params.toString();
        navigate(`${location.pathname}${nextSearch ? `?${nextSearch}` : ''}`, { replace: true });
    }, [location.pathname, location.search, navigate, routeOrderScope.reportScopeKey]);

    const exitSpecialListView = useCallback(() => {
        setCurrentView('main');
        setSelectedIds([]);
        setStatusMenuOrderId(null);
        setProductPopupOrderId(null);
        setInventorySlipOrderId(null);
        setShowFilters(false);
        setShowColumnSettings(false);
        navigate(buildOrderListUrl('main'));
    }, [navigate]);

    const buildNewOrderUrl = useCallback((targetKind = null) => {
        const params = new URLSearchParams();
        params.set('return_to', currentListUrl);

        const normalizedTargetKind = isDraftOrder(targetKind)
            ? DRAFT_ORDER_KIND
            : (targetKind ? MAIN_ORDER_KIND : (isDraftView ? DRAFT_ORDER_KIND : MAIN_ORDER_KIND));

        if (isDraftOrder(normalizedTargetKind)) {
            params.set('kind', DRAFT_ORDER_KIND);
        }

        return `/admin/orders/new?${params.toString()}`;
    }, [currentListUrl, isDraftView]);

    const handleCreateOrder = useCallback(() => {
        orderApi.preloadBootstrap({ mode: 'form' });
        persistCurrentOrderListState();
        navigate(buildNewOrderUrl());
    }, [buildNewOrderUrl, navigate, persistCurrentOrderListState]);

    const handleCreateDraftOrder = useCallback(() => {
        orderApi.preloadBootstrap({ mode: 'form' });
        persistCurrentOrderListState();
        navigate(buildNewOrderUrl(DRAFT_ORDER_KIND));
    }, [buildNewOrderUrl, navigate, persistCurrentOrderListState]);

    const handleCreateMainOrder = useCallback(() => {
        orderApi.preloadBootstrap({ mode: 'form' });
        persistCurrentOrderListState();
        navigate(buildNewOrderUrl(MAIN_ORDER_KIND));
    }, [buildNewOrderUrl, navigate, persistCurrentOrderListState]);

    const warmOrderEditor = useCallback((orderId) => {
        orderApi.preloadBootstrap({ mode: 'form' });
        if (orderId) {
            orderApi.preloadOne(orderId);
        }
    }, []);

    const openOrderEditor = useCallback((orderId, options = {}) => {
        const returnTo = options.returnTo || currentListUrl;
        const params = new URLSearchParams();
        params.set('return_to', returnTo);
        if (options.bulkReplaceMode) {
            params.set('bulk_replace', options.bulkReplaceMode);
        }

        warmOrderEditor(orderId);
        persistCurrentOrderListState();
        navigate(`/admin/orders/edit/${orderId}?${params.toString()}`);
    }, [currentListUrl, navigate, persistCurrentOrderListState, warmOrderEditor]);

    const handleBulkDelete = async () => {
        if (!selectedIds.length) return;
        if (!window.confirm('Xóa đơn hàng đã chọn?')) return;
        try {
            setLoading(true);
            await orderApi.bulkDelete(selectedIds, false);
            setNotification({ type: 'success', message: `Đã xóa ${selectedIds.length} đơn.` });
            setSelectedIds([]);
            fetchOrders(1);
        } catch (e) { setNotification({ type: 'error', message: 'Lỗi xóa đơn hàng.' }); } finally { setLoading(false); }
    };

    const handleBulkRestore = async () => {
        if (!selectedIds.length) return;
        try {
            setLoading(true);
            await orderApi.bulkRestore(selectedIds);
            setNotification({ type: 'success', message: `Đã khôi phục ${selectedIds.length} đơn.` });
            setSelectedIds([]);
            fetchOrders(1);
        } catch (e) { setNotification({ type: 'error', message: 'Lỗi khôi phục đơn hàng.' }); } finally { setLoading(false); }
    };

    const handleBulkForceDelete = async () => {
        if (!selectedIds.length) return;
        if (!window.confirm('Xóa vĩnh viễn các đơn đã chọn?')) return;
        try {
            setLoading(true);
            await orderApi.bulkDelete(selectedIds, true);
            setNotification({ type: 'success', message: `Đã xóa vĩnh viễn ${selectedIds.length} đơn.` });
            setSelectedIds([]);
            fetchOrders(1);
        } catch (e) { setNotification({ type: 'error', message: 'Lỗi xóa đơn hàng.' }); } finally { setLoading(false); }
    };

    const handleBulkDuplicate = useCallback(async () => {
        if (!selectedIds.length) return;

        try {
            setLoading(true);

            if (selectedIds.length === 1) {
                const response = await orderApi.duplicate(selectedIds[0], {
                    target_kind: DRAFT_ORDER_KIND,
                });
                const duplicatedOrderId = response?.data?.id;

                setSelectedIds([]);

                if (duplicatedOrderId) {
                    openOrderEditor(duplicatedOrderId, {
                        returnTo: buildOrderListUrl('draft'),
                    });
                    return;
                }
            } else {
                await orderApi.bulkDuplicate(selectedIds, DRAFT_ORDER_KIND);
            }

            setNotification({
                type: 'success',
                message: `Đã sao chép ${selectedIds.length} đơn thành đơn nháp mới`,
            });
            setSelectedIds([]);

            if (isDraftView) {
                fetchOrders(1);
                return;
            }

            navigateToListView('draft');
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Lỗi sao chép đơn hàng',
            });
        } finally {
            setLoading(false);
        }
    }, [fetchOrders, isDraftView, navigateToListView, openOrderEditor, selectedIds]);

    const handleBulkConvert = async (targetKind) => {
        if (!selectedIds.length) return;
        try {
            setLoading(true);
            const response = await orderApi.bulkConvert(selectedIds, targetKind);
            const keptOfficialCount = Number(response?.data?.kept_official_count || 0);
            const convertedCount = Number(response?.data?.converted_count ?? selectedIds.length);
            const targetView = isDraftOrder(targetKind) && convertedCount === 0 && keptOfficialCount > 0
                ? 'main'
                : getTargetListView(targetKind);
            setNotification({
                type: 'success',
                message: response?.data?.message || (targetView === 'draft' ? `Đã chuyển ${selectedIds.length} đơn sang đơn nháp` : `Đã chốt ${selectedIds.length} đơn thành đơn chính`),
            });
            setSelectedIds([]);
            navigateToListView(targetView);
        } catch (e) {
            setNotification({ type: 'error', message: e.response?.data?.message || 'Lỗi chuyển nhóm đơn' });
        } finally {
            setLoading(false);
        }
    };

    const handleOrderSourceChange = useCallback(async (order, nextSourceValue) => {
        const nextSource = normalizeOrderSource(nextSourceValue, UNKNOWN_ORDER_SOURCE);
        const previousSource = normalizeOrderSource(order?.source, UNKNOWN_ORDER_SOURCE);

        if (!order?.id || nextSource === previousSource) {
            return;
        }

        setSourceUpdatingOrderId(order.id);
        setOrders((currentOrders) => currentOrders.map((item) => (
            item.id === order.id ? { ...item, source: nextSource } : item
        )));

        try {
            await orderApi.update(order.id, { source: nextSource });
            setNotification({ type: 'success', message: 'Đã cập nhật nguồn đơn.' });
        } catch (error) {
            setOrders((currentOrders) => currentOrders.map((item) => (
                item.id === order.id ? { ...item, source: order.source } : item
            )));
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể cập nhật nguồn đơn.',
            });
        } finally {
            setSourceUpdatingOrderId(null);
        }
    }, []);

    const handleBulkSourceUpdate = useCallback(async (nextSourceValue) => {
        const nextSource = normalizeOrderSource(nextSourceValue, UNKNOWN_ORDER_SOURCE);
        const ids = [...selectedIdsRef.current];

        if (!ids.length || !nextSource) {
            return;
        }

        try {
            setLoading(true);
            await orderApi.bulkUpdate({ ids, source: nextSource });
            setOrders((currentOrders) => currentOrders.map((item) => (
                ids.includes(item.id) ? { ...item, source: nextSource } : item
            )));
            setNotification({ type: 'success', message: `Đã đổi nguồn ${ids.length} đơn.` });
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể đổi nguồn đơn hàng loạt.',
            });
        } finally {
            setLoading(false);
        }
    }, []);

    const handleBulkStatusUpdate = useCallback(async (nextStatusValue) => {
        const nextStatus = String(nextStatusValue || '').trim();
        const ids = [...selectedIdsRef.current];

        if (!ids.length || !nextStatus) {
            return;
        }

        const statusName = statusMap.get(String(nextStatus))?.name || nextStatus;

        try {
            setLoading(true);
            const response = await orderApi.bulkUpdate({
                ids,
                status: nextStatus,
                allow_shipping_override: true,
                reason: 'Cập nhật hàng loạt từ bảng quản lý đơn hàng',
            });
            const changedCount = Number(response?.data?.status_changed_count ?? ids.length);
            const unchangedCount = Number(response?.data?.status_unchanged_count ?? 0);
            const successMessage = changedCount > 0
                ? `Đã đổi trạng thái ${changedCount} đơn sang "${statusName}"${unchangedCount > 0 ? `, ${unchangedCount} đơn đã ở trạng thái này` : ''}.`
                : `${unchangedCount || ids.length} đơn đã ở trạng thái "${statusName}".`;

            setOrders((currentOrders) => currentOrders.map((item) => (
                ids.includes(item.id) ? { ...item, status: nextStatus } : item
            )));
            setSelectedIds([]);
            setShowSelectedOnly(false);
            setNotification({ type: 'success', message: successMessage });
            await fetchOrders(pagination.current_page || 1, filters, pagination.per_page, sortConfig);
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể đổi trạng thái đơn hàng loạt.',
            });
        } finally {
            setLoading(false);
        }
    }, [fetchOrders, filters, pagination.current_page, pagination.per_page, setSelectedIds, setShowSelectedOnly, sortConfig, statusMap]);

    const handleBulkProfitCenterUpdate = useCallback(async (nextProfitCenterValue) => {
        const ids = [...selectedIdsRef.current];
        if (!ids.length || !nextProfitCenterValue) {
            return;
        }

        const profitCenterId = nextProfitCenterValue === '__clear__'
            ? null
            : Number(nextProfitCenterValue);
        if (nextProfitCenterValue !== '__clear__' && (!Number.isInteger(profitCenterId) || profitCenterId <= 0)) {
            return;
        }

        try {
            setLoading(true);
            await orderApi.bulkUpdate({ ids, profit_center_id: profitCenterId });
            const nextProfitCenter = profitCenterId
                ? profitCenterById.get(String(profitCenterId)) || null
                : null;
            setOrders((currentOrders) => currentOrders.map((item) => (
                ids.includes(item.id)
                    ? {
                        ...item,
                        profit_center_id: profitCenterId,
                        profit_center: nextProfitCenter,
                        profitCenter: nextProfitCenter,
                    }
                    : item
            )));
            setNotification({ type: 'success', message: `Đã đổi người quản lý ${ids.length} đơn.` });
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể đổi người quản lý đơn hàng loạt.',
            });
        } finally {
            setLoading(false);
        }
    }, [profitCenterById]);

    const handleBulkAttributeUpdate = useCallback(async (customAttributes) => {
        const ids = [...selectedIdsRef.current];
        if (!ids.length || !customAttributes || Object.keys(customAttributes).length === 0) return;

        try {
            setBulkAttributeSubmitting(true);
            const response = await orderApi.bulkUpdate({ ids, custom_attributes: customAttributes });
            const updatedCount = Number(response?.data?.updated_count || ids.length);
            setNotification({
                type: 'success',
                message: `Đã cập nhật thuộc tính cho ${updatedCount} đơn.`,
            });
            setBulkAttributeOpen(false);
            await fetchOrders(pagination.current_page);
        } catch (error) {
            setNotification({
                type: 'error',
                message: error.response?.data?.message || 'Không thể cập nhật thuộc tính hàng loạt.',
            });
        } finally {
            setBulkAttributeSubmitting(false);
        }
    }, [fetchOrders, pagination.current_page]);

    const handleCopy = (t, e) => {
        if (e) e.stopPropagation();
        navigator.clipboard.writeText(t);
        setCopiedText(t);
        setTimeout(() => setCopiedText(null), 2000);
    };

    const getStatusStyle = (s) => {
        const f = statusMap.get(String(s));
        return getStatusBadgeStyle(f?.color);
    };

    const areAllVisibleOrdersSelected = orders.length > 0
        && orders.every((order) => selectedIds.includes(order.id));

    const handleExitSelectedOnlyMode = useCallback(() => {
        const restorePage = selectedOnlyRestorePageRef.current ?? pagination.current_page ?? 1;
        selectedOnlyRestorePageRef.current = null;
        setShowSelectedOnly(false);
        fetchOrders(restorePage, filters, pagination.per_page, sortConfig);
    }, [fetchOrders, filters, pagination.current_page, pagination.per_page, sortConfig]);

    const handleToggleSelectedOnly = useCallback(() => {
        if (selectedIdsRef.current.length === 0) {
            return;
        }

        if (showSelectedOnlyRef.current) {
            handleExitSelectedOnlyMode();
            return;
        }

        selectedOnlyRestorePageRef.current = pagination.current_page ?? 1;
        setShowSelectedOnly(true);
        fetchOrders(1, filters, pagination.per_page, sortConfig);
    }, [fetchOrders, filters, handleExitSelectedOnlyMode, pagination.current_page, pagination.per_page, sortConfig]);

    const handleClearSelectedOrders = useCallback(() => {
        setSelectedIds([]);

        if (showSelectedOnlyRef.current) {
            handleExitSelectedOnlyMode();
        }
    }, [handleExitSelectedOnlyMode]);

    const toggleSelectAll = () => {
        const visibleOrderIdMap = new Map(orders.map((order) => [String(order.id), order.id]));
        const nextSelectedIds = areAllVisibleOrdersSelected
            ? selectedIdsRef.current.filter((id) => !visibleOrderIdMap.has(String(id)))
            : Array.from(
                new Map([
                    ...selectedIdsRef.current.map((id) => [String(id), id]),
                    ...orders.map((order) => [String(order.id), order.id]),
                ]).values(),
            );

        setSelectedIds(nextSelectedIds);

        if (!showSelectedOnlyRef.current) {
            return;
        }

        if (nextSelectedIds.length === 0) {
            handleExitSelectedOnlyMode();
            return;
        }

        fetchOrders(1, filters, pagination.per_page, sortConfig);
    };

    const toggleSelectOrder = (id) => {
        const nextSelectedIds = selectedIdsRef.current.includes(id)
            ? selectedIdsRef.current.filter((item) => item !== id)
            : [...selectedIdsRef.current, id];

        setSelectedIds(nextSelectedIds);

        if (!showSelectedOnlyRef.current) {
            return;
        }

        if (nextSelectedIds.length === 0) {
            handleExitSelectedOnlyMode();
            return;
        }

        fetchOrders(1, filters, pagination.per_page, sortConfig);
    };

    const activeCount = () => {
        let c = 0;
        if (filters.order_ids?.length) c++;
        if (filters.inventory_product_ids?.length || filters.inventory_stock_scope) c++;
        if (filters.status?.length) c++;
        if (filters.status_exclude?.length) c++;
        if (filters.customer_name) c++;
        if (filters.order_number) c++;
        if (canViewCustomerPhone && filters.customer_phone) c++;
        if (filters.order_type?.length) c++;
        if (filters.profit_manager_id) c++;
        if (filters.shipping_carrier_code) c++;
        if (isOutsideDeliveryUnpaidFilterActive) c++;
        INVENTORY_SLIP_FILTERS.forEach(({ key }) => {
            if (filters[key]) c++;
        });
        if (filters.created_at_from || filters.created_at_to) c++;
        if (filters.shipping_dispatched_from || filters.shipping_dispatched_to) c++;
        if (filters.attributes) c += Object.keys(filters.attributes).length;
        return c;
    };

    const { listTitle, emptyTitle, emptyDescription, selectedLabel, createTitle } = currentViewMeta;
    const renderOrderSearch = (
        containerClassName = 'flex-1 relative',
        placeholder = canViewCustomerPhone
            ? 'Tìm tên SP, mã SP, mã đơn, khách hàng, SĐT, mã vận đơn... Enter hoặc dấu phẩy để thêm'
            : 'Tìm tên SP, mã SP, mã đơn, khách hàng, mã vận đơn... Enter hoặc dấu phẩy để thêm'
    ) => (
        <div className={containerClassName} ref={searchContainerRef}>
            <MultiKeywordSearchInput
                keywords={filters.search_terms}
                draftValue={filters.search_input}
                placeholder={placeholder}
                onFocus={() => setShowSearchHistory(true)}
                onChange={({ keywords, draftValue }) => {
                    const nextFilters = {
                        ...filters,
                        search_terms: keywords,
                        search_input: draftValue,
                    };
                    const nextSearchTerms = buildActiveKeywordTokens(keywords, draftValue);
                    const shouldClearSearchImmediately = activeSearchTerms.length > 0 && nextSearchTerms.length === 0;

                    setFilters(nextFilters);

                    if (!shouldClearSearchImmediately) {
                        return;
                    }

                    suppressSearchSyncRef.current = true;
                    localStorage.removeItem('order_list_search_current');
                    setShowSearchHistory(false);

                    const selectedOnlyIds = showSelectedOnlyRef.current
                        ? parseOrderIdList(selectedIdsRef.current)
                        : [];
                    const explicitScopedIds = parseOrderIdList(nextFilters.order_ids);
                    const scopedOrderIds = isReturnWorkbenchView
                        ? (explicitScopedIds.length ? explicitScopedIds : returnWorkbenchIds)
                        : explicitScopedIds;
                    const params = buildOrderListRequestParams({
                        filters: nextFilters,
                        sortConfig,
                        page: 1,
                        perPage: pagination.per_page,
                        isMainView,
                        isDraftView,
                        isTrashView,
                        scopedOrderIds,
                        selectedOnlyIds,
                        canViewCustomerPhone,
                    });
                    const restoredFromCache = restoreClearSearchResponse(params);

                    fetchOrders(1, nextFilters, pagination.per_page, sortConfig, {
                        silentRefresh: restoredFromCache,
                    });
                }}
            />
            {showSearchHistory && searchHistory.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-primary/20 shadow-2xl z-[60] rounded-sm py-2 overflow-hidden animate-in fade-in slide-in-from-top-1 duration-200">
                    <div className="flex justify-between items-center px-3 mb-2 border-b border-primary/10 pb-1"><span className="text-[10px] font-bold text-primary/40 uppercase tracking-widest">Tìm kiếm gần đây</span><button onClick={(e) => { e.stopPropagation(); setSearchHistory([]); localStorage.removeItem('order_search_history'); }} className="text-[10px] text-brick hover:underline font-bold">Xóa tất cả</button></div>
                    <div className="max-h-56 overflow-y-auto custom-scrollbar">
                        {searchHistory.map((h, i) => (
                            <div key={i} className="group flex items-center justify-between px-3 py-1.5 hover:bg-primary/5 cursor-pointer transition-colors" onClick={() => { setFilters((prev) => ({ ...prev, search_terms: parseKeywordTokens(h), search_input: '' })); setShowSearchHistory(false); }}>
                                <div className="flex items-center gap-2 overflow-hidden"><span className="material-symbols-outlined text-[16px] text-primary/30">history</span><span className="text-[13px] text-[#0F172A] truncate font-medium">{h}</span></div>
                                <button onClick={(e) => { e.stopPropagation(); const updated = searchHistory.filter(x => x !== h); setSearchHistory(updated); localStorage.setItem('order_search_history', JSON.stringify(updated)); }} className="opacity-0 group-hover:opacity-100 p-1 hover:text-brick transition-all rounded-full hover:bg-primary/5"><span className="material-symbols-outlined text-[14px]">close</span></button>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
    const renderBulkIconSelect = ({ title, icon, disabled = false, onChange, children }) => (
        <div className="relative h-9 w-9 shrink-0" title={title}>
            <div className={`pointer-events-none absolute inset-0 flex items-center justify-center rounded-sm border transition-all ${disabled ? 'border-primary/10 bg-white text-primary/30' : 'border-primary/15 bg-white text-primary shadow-sm'}`}>
                <span className="material-symbols-outlined text-[18px]">{icon}</span>
            </div>
            <select
                defaultValue=""
                onClick={(event) => event.stopPropagation()}
                onChange={onChange}
                disabled={disabled}
                aria-label={title}
                className="absolute inset-0 h-9 w-9 cursor-pointer opacity-0 disabled:cursor-not-allowed"
            >
                {children}
            </select>
        </div>
    );

    return (
        <div className="absolute inset-0 z-10 flex h-full w-full flex-col bg-[#fcfcfa] p-3 pb-24 animate-fade-in lg:p-6 lg:pb-6">
            <style>{`
                @keyframes refresh-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
                .animate-refresh-spin { animation: refresh-spin 0.8s linear infinite; }
                .admin-page-container { font-family: 'Roboto', sans-serif; display: flex; flex-direction: column; height: 100%; background-color: #F8FAFC; }
                .admin-header-title { font-size: 15px !important; font-weight: 800 !important; color: #1B365D !important; text-transform: uppercase !important; letter-spacing: 0.1em !important; }
                .order-status-temp-chip-list > button:last-of-type { display: none; }
                .order-status-active-filter > button:last-of-type { display: none; }
                .admin-text-13 { font-size: 13px !important; color: #0F172A !important; }
                .admin-table-header { font-size: 11px !important; font-weight: 900 !important; color: #1B365D !important; text-transform: uppercase !important; letter-spacing: 0.15em !important; background-color: #F0F4F8 !important; }
                .sticky-col-0 { position: sticky; left: 0; z-index: 10; background: #FCFEFF; border-right: 2px solid #E2E8F0 !important; }
                .sticky-col-1 { position: sticky; left: 48px; z-index: 10; background: #FCFEFF; border-right: 1px solid #E2E8F0 !important; }
                tr:hover .sticky-col-0, tr:hover .sticky-col-1 { background-color: #F1F5F9 !important; }
                tr.bg-primary\/5 .sticky-col-0, tr.bg-primary\/5 .sticky-col-1 { background-color: #E2E8F0 !important; }
                .table-scrollbar::-webkit-scrollbar { width: 10px; height: 10px; }
                .table-scrollbar::-webkit-scrollbar-track { background: #F0F4F8; }
                .table-scrollbar::-webkit-scrollbar-thumb { background: #1B365D; border: 2px solid #F0F4F8; border-radius: 5px; }
            `}</style>

            {notification && (
                <div className={`fixed top-6 right-6 z-[100] p-4 rounded-sm shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-top-4 duration-300 ${notification.type === 'error' ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-green-50 text-green-700 border border-green-200'}`}>
                    <span className="material-symbols-outlined">{notification.type === 'error' ? 'report' : 'check_circle'}</span>
                    <span className="font-bold">{notification.message}</span>
                    <button onClick={() => setNotification(null)} className="ml-2 opacity-50 hover:opacity-100"><span className="material-symbols-outlined">close</span></button>
                </div>
            )}

            <div className="flex-none bg-[#F8FAFC] pb-4 space-y-2">
                <div className="hidden items-center justify-between gap-3 lg:flex">
                    <h1 className="admin-header-title italic">{listTitle}</h1>
                    <AccountSelector user={user} reloadOnAutoSelect={false} />
                </div>

                <div className="flex flex-col gap-3 rounded-[22px] border border-primary/10 bg-white p-3 shadow-sm lg:flex-row lg:items-center lg:gap-2 lg:rounded-sm lg:p-2">
                    <div className="grid grid-cols-2 gap-2 lg:hidden">
                        {!isTrashView && canCreateOrders && (
                            <>
                                <button
                                    type="button"
                                    onClick={handleCreateDraftOrder}
                                    className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[18px] bg-primary px-4 text-[12px] font-black uppercase tracking-[0.12em] text-white shadow-[0_18px_36px_-24px_rgba(27,54,93,0.7)] transition-all hover:bg-brick"
                                >
                                    <span className="material-symbols-outlined text-[18px]">draft_orders</span>
                                    Đơn nháp mới
                                </button>
                                <button
                                    type="button"
                                    onClick={handleCreateMainOrder}
                                    className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[18px] border border-primary/10 bg-primary/[0.04] px-4 text-[12px] font-black uppercase tracking-[0.12em] text-primary transition-all hover:border-primary/25 hover:bg-primary/[0.08]"
                                >
                                    <span className="material-symbols-outlined text-[18px]">add_circle</span>
                                    Tạo đơn
                                </button>
                            </>
                        )}
                    </div>

                    <div className={`grid gap-2 lg:hidden ${!isReturnFollowupView ? 'grid-cols-4' : 'grid-cols-3'}`}>
                        <button type="button" onClick={() => navigateToListView('main')} className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-[16px] border px-2 text-[10px] font-black uppercase tracking-[0.12em] transition-all ${isMainView ? 'border-primary bg-primary text-white shadow-sm' : 'border-primary/10 bg-white text-primary/60'}`}>
                            <span className="material-symbols-outlined text-[18px]">receipt_long</span>
                            Đơn
                        </button>
                        <button type="button" onClick={() => navigateToListView('draft')} className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-[16px] border px-2 text-[10px] font-black uppercase tracking-[0.12em] transition-all ${isDraftView ? 'border-primary bg-primary text-white shadow-sm' : 'border-primary/10 bg-white text-primary/60'}`}>
                            <span className="material-symbols-outlined text-[18px]">draft_orders</span>
                            Nháp
                        </button>
                        {!isReturnFollowupView && (
                            <button
                                type="button"
                                data-filter-btn
                                onClick={() => { if (!showFilters) setTempFilters({ ...filters }); setShowFilters(!showFilters); }}
                                className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-[16px] border px-2 text-[10px] font-black uppercase tracking-[0.12em] transition-all ${showFilters || activeCount() > 0 ? 'border-primary bg-primary text-white shadow-sm' : 'border-primary/10 bg-white text-primary/60'}`}
                            >
                                <span className="material-symbols-outlined text-[18px]">filter_alt</span>
                                Lọc
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={openWarehouseSequenceManager}
                            className="inline-flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-[16px] border border-gold/25 bg-gold/5 px-2 text-[10px] font-black uppercase tracking-[0.12em] text-primary transition-all hover:border-gold/45 hover:bg-gold/10"
                            title="Quản lý số thứ tự"
                        >
                            <span className="material-symbols-outlined text-[18px]">format_list_numbered</span>
                            STT
                        </button>
                    </div>

                    {selectedIds.length === 0 && renderOrderSearch(
                        'relative w-full lg:order-last lg:flex-1',
                        canViewCustomerPhone
                            ? 'Tìm tên SP, mã SP, mã đơn, khách hàng, SĐT, mã vận đơn...'
                            : 'Tìm tên SP, mã SP, mã đơn, khách hàng, mã vận đơn...'
                    )}

                    <div className="hidden flex-wrap items-center gap-2 lg:flex">
                        {!isTrashView && canCreateOrders && (
                            <button type="button" onClick={handleCreateOrder} title={createTitle} className="bg-brick text-white p-1.5 rounded-sm w-9 h-9 flex items-center justify-center transition-all hover:bg-umber">
                                <span className="material-symbols-outlined text-[18px]">add</span>
                            </button>
                        )}

                        {!isMainView && (
                            <button
                                type="button"
                                onClick={exitSpecialListView}
                                title="Quay lại bảng đơn hàng"
                                className="h-9 px-3 rounded-sm border border-primary/15 bg-white text-primary flex items-center gap-1.5 transition-all hover:bg-primary hover:text-white shadow-sm"
                            >
                                <span className="material-symbols-outlined text-[18px]">arrow_back</span>
                                <span className="text-[12px] font-semibold whitespace-nowrap">Đơn hàng</span>
                            </button>
                        )}

                        <div className="flex items-center gap-1 rounded-sm border border-primary/10 bg-[#FCFEFF] p-1">
                            <button type="button" onClick={() => navigateToListView('draft')} title="Đơn nháp" className={`h-9 w-9 rounded-sm flex items-center justify-center transition-all ${isDraftView ? 'bg-primary text-white shadow-sm' : 'text-primary/60 hover:bg-primary/5'}`}>
                                <span className="material-symbols-outlined text-[18px]">draft_orders</span>
                            </button>
                            <button type="button" onClick={handleOutsideDeliveryUnpaidToggle} title="Ship ngoài chưa trả" className={`relative h-9 w-9 rounded-sm flex items-center justify-center transition-all ${isOutsideDeliveryUnpaidFilterActive ? 'bg-orange-500 text-white shadow-sm' : 'text-orange-600 hover:bg-orange-50'}`}>
                                <span className="material-symbols-outlined text-[18px]">local_shipping</span>
                                {outsideDeliveryUnpaidCount > 0 && (
                                    <span className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black flex items-center justify-center ${isOutsideDeliveryUnpaidFilterActive ? 'bg-white text-orange-600' : 'bg-brick text-white'}`}>
                                        {outsideDeliveryUnpaidCount > 99 ? '99+' : outsideDeliveryUnpaidCount}
                                    </span>
                                )}
                            </button>
                            <button type="button" onClick={() => navigateToListView('trash')} title="Thùng rác" className={`h-9 w-9 rounded-sm flex items-center justify-center transition-all ${isTrashView ? 'bg-primary text-white shadow-sm' : 'text-primary/60 hover:bg-primary/5'}`}>
                                <span className="material-symbols-outlined text-[18px]">delete</span>
                            </button>
                            <button type="button" onClick={() => navigateToListView(RETURN_FOLLOWUP_VIEW)} title="Rà soát đơn treo hoàn" className={`h-9 w-9 rounded-sm flex items-center justify-center transition-all ${isReturnFollowupView ? 'bg-primary text-white shadow-sm' : 'text-primary/60 hover:bg-primary/5'}`}>
                                <span className="material-symbols-outlined text-[18px]">fact_check</span>
                            </button>
                            <button type="button" onClick={() => navigateToListView(RETURN_WORKBENCH_VIEW)} title="Mục tạm hoàn" className={`relative h-9 w-9 rounded-sm flex items-center justify-center transition-all ${isReturnWorkbenchView ? 'bg-primary text-white shadow-sm' : 'text-primary/60 hover:bg-primary/5'}`}>
                                <span className="material-symbols-outlined text-[18px]">inbox</span>
                                {workbenchOrderCount > 0 && (
                                    <span className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black flex items-center justify-center ${isReturnWorkbenchView ? 'bg-white text-primary' : 'bg-primary text-white'}`}>
                                        {workbenchOrderCount > 99 ? '99+' : workbenchOrderCount}
                                    </span>
                                )}
                            </button>
                        </div>

                        <div className="w-[1px] h-6 bg-primary/20 mx-1"></div>

                        <button data-column-settings-btn onClick={() => setShowColumnSettings(!showColumnSettings)} className={`p-1.5 border rounded-sm w-9 h-9 flex items-center justify-center transition-all ${showColumnSettings ? 'bg-primary text-white border-primary shadow-sm' : 'bg-white text-primary border-primary/30 hover:bg-primary/5'}`} title="Cấu hình hiển thị cột"><span className="material-symbols-outlined text-[18px]">settings_suggest</span></button>
                        <button data-filter-btn onClick={() => { if (!showFilters) setTempFilters({ ...filters }); setShowFilters(!showFilters); }} className={`p-1.5 border transition-all rounded-sm w-9 h-9 flex items-center justify-center ${showFilters || activeCount() > 0 ? 'bg-primary text-white border-primary shadow-inner' : 'bg-white text-primary border-primary/20 hover:bg-primary/5'}`} title="Bộ lọc nâng cao"><span className="material-symbols-outlined text-[18px]">filter_alt</span></button>
                        {canQuickSelect && (
                            <button
                                type="button"
                                onClick={() => setQuickSelectPanelOpen((current) => !current)}
                                className={`p-1.5 border transition-all rounded-sm w-9 h-9 flex items-center justify-center ${quickSelectPanelOpen || quickSelectResult ? 'bg-primary text-white border-primary shadow-inner' : 'bg-white text-primary border-primary/20 hover:bg-primary/5'}`}
                                title="Chọn nhanh nhiều đơn"
                            >
                                <span className="material-symbols-outlined text-[18px]">playlist_add_check</span>
                            </button>
                        )}
                        {isMainView && canViewCost && (
                            <button
                                type="button"
                                onClick={openImportCostRefreshModal}
                                title="Cập nhật giá nhập theo khoảng ngày hoặc toàn bộ lịch sử"
                                className="h-9 w-9 rounded-sm border border-primary/15 bg-white text-primary flex items-center justify-center transition-all hover:bg-primary hover:text-white shadow-sm"
                            >
                                <span className="material-symbols-outlined text-[18px]">price_change</span>
                            </button>
                        )}
                        {isMainView && (
                            <button
                                type="button"
                                onClick={handleMoveSelectedToReturnWorkbench}
                                disabled={selectedBatchReturnState.validOrders.length === 0}
                                title={
                                    selectedBatchReturnState.validOrders.length > 0
                                        ? 'Đưa các đơn đã chọn vào mục tạm hoàn'
                                        : (selectedBatchReturnState.firstInvalidReason || 'Chọn đơn để đưa vào mục tạm hoàn')
                                }
                                className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${
                                    selectedBatchReturnState.validOrders.length > 0
                                        ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-600 hover:text-white shadow-sm'
                                        : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'
                                }`}
                            >
                                <span className="material-symbols-outlined text-[18px]">move_to_inbox</span>
                            </button>
                        )}

                        {isTrashView ? (
                            <>
                                <button onClick={handleBulkDuplicate} disabled={selectedIds.length === 0} title="Sao chép đơn hàng" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-white text-primary border-primary/20 hover:bg-primary/5 shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">content_copy</span></button>
                                <button onClick={handleBulkRestore} disabled={selectedIds.length === 0} title="Khôi phục" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-green-600/10 text-green-600 border-green-600/20 hover:bg-green-600 hover:text-white shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">restore_from_trash</span></button>
                                {canDeleteOrdersPermanently && <button onClick={handleBulkForceDelete} disabled={selectedIds.length === 0} title="Xóa vĩnh viễn" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-brick/10 text-brick border-brick/20 hover:bg-brick hover:text-white shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">delete_forever</span></button>}
                            </>
                        ) : (
                            <>
                                <button onClick={handleBulkDuplicate} disabled={selectedIds.length === 0} title="Sao chép đơn hàng" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-white text-primary border-primary/20 hover:bg-primary/5 shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">content_copy</span></button>
                                <button onClick={handleBulkPrint} disabled={selectedIds.length === 0 || printingOrders || printConfirmState.open || printTemplateState.open} title="In đơn" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 && !printingOrders && !printConfirmState.open && !printTemplateState.open ? 'bg-white text-primary border-primary/20 hover:bg-primary/5 shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className={`material-symbols-outlined text-[18px] ${printingOrders ? 'animate-refresh-spin' : ''}`}>{printingOrders ? 'progress_activity' : 'local_printshop'}</span></button>
                                {isMainView && <button type="button" onClick={() => setPrintHistoryOpen(true)} disabled={printingOrders || printConfirmState.open} title="Lịch sử in đơn (3 ngày)" aria-label="Lịch sử in đơn" className="flex h-9 w-9 items-center justify-center rounded-sm border border-primary/20 bg-white text-primary shadow-sm transition-all hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-40"><span className="material-symbols-outlined text-[18px]">history</span></button>}
                                <button
                                    type="button"
                                    onClick={openWarehousePickingReplacementModal}
                                    disabled={selectedIds.length === 0 || warehousePickingReplacementLoading || warehousePickingReplacementSaving}
                                    title="Đổi khi nhặt hàng"
                                    className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${
                                        selectedIds.length > 0 && !warehousePickingReplacementLoading && !warehousePickingReplacementSaving
                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-600 hover:text-white shadow-sm'
                                            : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'
                                    }`}
                                >
                                    <span className={`material-symbols-outlined text-[18px] ${warehousePickingReplacementLoading ? 'animate-refresh-spin' : ''}`}>
                                        {warehousePickingReplacementLoading ? 'progress_activity' : 'inventory_2'}
                                    </span>
                                </button>
                                <button onClick={handleBulkExportPdf} disabled={selectedIds.length === 0 || exportingPdf} title="Tải PDF đơn hàng về máy" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 && !exportingPdf ? 'bg-white text-primary border-primary/20 hover:bg-primary/5 shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className={`material-symbols-outlined text-[18px] ${exportingPdf ? 'animate-refresh-spin' : ''}`}>{exportingPdf ? 'progress_activity' : 'picture_as_pdf'}</span></button>
                                {/* ViettelPost Export Button */}
                                <div className="relative flex items-center gap-1">
                                    <button
                                        id="vtp-export-btn"
                                        onClick={() => setVtpExportOpen(true)}
                                        disabled={selectedIds.length === 0 || vtpExporting}
                                        title="Xuất Excel gửi Viettel Post"
                                        className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all text-[12px] font-bold ${
                                            selectedIds.length > 0 && !vtpExporting
                                                ? 'bg-violet-50 text-violet-700 border-violet-300 hover:bg-violet-600 hover:text-white shadow-sm'
                                                : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'
                                        }`}
                                    >
                                        <span className={`material-symbols-outlined text-[16px] ${vtpExporting ? 'animate-refresh-spin' : ''}`}>
                                            {vtpExporting ? 'progress_activity' : 'description'}
                                        </span>
                                    </button>
                                    
                                    <button
                                        type="button"
                                        onClick={() => setVtpTrackingImportOpen(true)}
                                        title="Nhập mã vận đơn từ Excel kết quả VTP"
                                        className="h-9 w-9 rounded-sm border border-emerald-200 bg-emerald-50 text-emerald-700 flex items-center justify-center transition-all hover:bg-emerald-600 hover:text-white shadow-sm"
                                    >
                                        <span className="material-symbols-outlined text-[18px]">sync_alt</span>
                                    </button>

                                    {/* VTP Export Modal */}
                                    {vtpExportOpen && (
                                        <div className="fixed inset-0 z-[99999] flex items-center justify-center">
                                            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !vtpExporting && setVtpExportOpen(false)} />
                                            <div className="relative bg-white rounded-sm shadow-2xl w-full max-w-md mx-4 overflow-hidden">
                                                {/* Header */}
                                                <div className="px-6 py-4 border-b border-violet-100 bg-gradient-to-r from-violet-600 to-purple-700 flex items-center justify-between">
                                                    <div className="flex items-center gap-3">
                                                        <span className="material-symbols-outlined text-white text-[22px]">description</span>
                                                        <div>
                                                            <p className="text-[10px] font-black text-violet-200 uppercase tracking-[0.2em]">Xuất file</p>
                                                            <h3 className="text-[15px] font-extrabold text-white">Tạo đơn hàng Viettel Post</h3>
                                                        </div>
                                                    </div>
                                                    <button onClick={() => !vtpExporting && setVtpExportOpen(false)} className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-white transition-all">
                                                        <span className="material-symbols-outlined text-[18px]">close</span>
                                                    </button>
                                                </div>

                                                {/* Body */}
                                                <div className="px-6 py-5">
                                                    <div className="mb-4 p-3.5 rounded-sm bg-violet-50 border border-violet-100 flex items-start gap-2.5">
                                                        <span className="material-symbols-outlined text-violet-500 text-[18px] mt-0.5 shrink-0">info</span>
                                                        <p className="text-[12px] text-violet-700 leading-relaxed">
                                                            Hệ thống sẽ xuất file Excel <strong>{selectedIds.length} đơn</strong> theo mẫu Viettel Post và tự động chuyển các đơn sang trạng thái <strong>"Đã tạo đơn"</strong>.
                                                        </p>
                                                    </div>

                                                    <label className="block mb-1.5 text-[11px] font-black text-primary/60 uppercase tracking-widest">
                                                        Tên hàng hóa khai báo <span className="text-brick">*</span>
                                                    </label>
                                                    <input
                                                        id="vtp-goods-name-input"
                                                        type="text"
                                                        value={vtpGoodsName}
                                                        onChange={(e) => setVtpGoodsName(e.target.value)}
                                                        placeholder="VD: Gốm sứ cao cấp dễ vỡ, Bộ đồ thờ..."
                                                        className="w-full h-10 px-3 border border-primary/20 rounded-sm text-[14px] focus:outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100 transition-all"
                                                        onKeyDown={(e) => e.key === 'Enter' && !vtpExporting && handleExportViettelPost()}
                                                        autoFocus
                                                    />
                                                    <p className="mt-1.5 text-[11px] text-primary/40">Tên này sẽ được điền vào cột "Tên hàng hóa" cho tất cả đơn trong file xuất ra.</p>
                                                    <label className="mt-4 flex items-start gap-2.5 cursor-pointer text-[13px] text-primary">
                                                        <input
                                                            type="checkbox"
                                                            checked={vtpReinforceGoods}
                                                            onChange={(e) => setVtpReinforceGoods(e.target.checked)}
                                                            disabled={vtpExporting}
                                                            className="mt-0.5 h-4 w-4 accent-violet-600"
                                                        />
                                                        <span>
                                                            <strong>Gia cố hàng hóa</strong>
                                                            <span className="block text-[11px] text-primary/50">Thêm mã GGC vào dịch vụ cộng thêm của tất cả đơn được chọn.</span>
                                                        </span>
                                                    </label>
                                                </div>

                                                {/* Footer */}
                                                <div className="px-6 py-4 border-t border-primary/10 bg-primary/3 flex items-center justify-end gap-3">
                                                    <button
                                                        onClick={() => !vtpExporting && setVtpExportOpen(false)}
                                                        disabled={vtpExporting}
                                                        className="h-9 px-4 rounded-sm border border-primary/20 text-[13px] font-bold text-primary/60 hover:bg-primary/5 transition-all disabled:opacity-50"
                                                    >
                                                        Hủy
                                                    </button>
                                                    <button
                                                        id="vtp-export-confirm-btn"
                                                        onClick={handleExportViettelPost}
                                                        disabled={vtpExporting || !vtpGoodsName.trim()}
                                                        className={`h-9 px-5 rounded-sm text-[13px] font-bold transition-all flex items-center gap-2 ${
                                                            vtpExporting || !vtpGoodsName.trim()
                                                                ? 'bg-violet-200 text-violet-400 cursor-not-allowed'
                                                                : 'bg-violet-600 hover:bg-violet-700 text-white shadow-sm'
                                                        }`}
                                                    >
                                                        {vtpExporting ? (
                                                            <><span className="material-symbols-outlined text-[16px] animate-refresh-spin">progress_activity</span>Đang xuất...</>
                                                        ) : (
                                                            <><span className="material-symbols-outlined text-[16px]">file_download</span>Tải xuống Excel</>
                                                        )}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                                {canDeleteOrders && <button onClick={handleBulkDelete} disabled={selectedIds.length === 0} title="Chuyển vào thùng rác" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-brick/10 text-brick border-brick/20 hover:bg-brick hover:text-white shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">delete_sweep</span></button>}
                                {canCreateBatchReturn && (
                                    <button
                                        type="button"
                                        onClick={openBatchReturnCreateModal}
                                        disabled={!selectedBatchReturnState.canSubmit}
                                        title={
                                            selectedIds.length === 0
                                                ? 'Chọn đơn để tạo phiếu hoàn theo lô'
                                                : selectedBatchReturnState.canSubmit
                                                    ? 'Tạo phiếu hoàn theo lô'
                                                    : (selectedBatchReturnState.firstInvalidReason || 'Danh sách đơn đã chọn không hợp lệ để lập phiếu hoàn theo lô')
                                        }
                                        className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${
                                            selectedBatchReturnState.canSubmit
                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-600 hover:text-white'
                                                : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'
                                        }`}
                                    >
                                        <span className="material-symbols-outlined text-[18px]">assignment_return</span>
                                    </button>
                                )}
                                {isDraftView && (
                                    <button onClick={() => handleBulkConvert(MAIN_ORDER_KIND)} disabled={selectedIds.length === 0} title="Chốt thành đơn chính" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-primary/10 text-primary border-primary/20 hover:bg-primary hover:text-white shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">published_with_changes</span></button>
                                )}
                                {isReturnWorkbenchView && (
                                    <button
                                        type="button"
                                        onClick={handleRemoveSelectedFromReturnWorkbench}
                                        disabled={selectedIds.length === 0}
                                        title="Gỡ khỏi mục tạm"
                                        className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-600 hover:text-white shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}
                                    >
                                        <span className="material-symbols-outlined text-[18px]">remove_from_queue</span>
                                    </button>
                                )}
                                {isReturnWorkbenchView && (
                                    <button
                                        type="button"
                                        onClick={handleClearReturnWorkbench}
                                        disabled={workbenchOrderCount === 0}
                                        title="Làm trống mục tạm"
                                        className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${workbenchOrderCount > 0 ? 'bg-white text-brick border-brick/20 hover:bg-brick hover:text-white shadow-sm' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}
                                    >
                                        <span className="material-symbols-outlined text-[18px]">inbox_customize</span>
                                    </button>
                                )}
                            </>
                        )}

                        {SHIPPING_ALERTS_ENABLED && isMainView && (
                            <div className="relative" ref={shippingAlertRef}>
                                <button type="button" data-shipping-alert-btn onClick={() => setShowShippingAlerts((current) => !current)} className={`p-1.5 border rounded-sm w-9 h-9 flex items-center justify-center transition-all ${showShippingAlerts || shippingAlertUnread.length > 0 ? 'bg-primary text-white border-primary shadow-sm' : 'bg-white text-primary border-primary/20 hover:bg-primary/5'}`} title="Cảnh báo vận chuyển">
                                    <span className="material-symbols-outlined text-[18px]">notifications_active</span>
                                    {shippingAlertUnread.length > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-brick text-white text-[10px] font-black flex items-center justify-center">{shippingAlertUnread.length}</span>}
                                </button>
                                {showShippingAlerts && <ShippingAlertsPopover alerts={shippingAlerts} unreadCount={shippingAlertUnread.length} onClose={() => setShowShippingAlerts(false)} onOpenOrder={handleOpenShippingAlert} onMarkAllSeen={() => markShippingAlertsSeen()} />}
                            </div>
                        )}
                        <button onClick={handleRefresh} disabled={loading} title="Làm mới" className="bg-white text-primary border border-primary/20 p-1.5 rounded-sm w-9 h-9 transition-all flex items-center justify-center hover:bg-primary/5"><span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-refresh-spin' : ''}`}>refresh</span></button>

                        {isMainView && (
                            <>
                            <button type="button" onClick={openDispatchModal} disabled={selectedIds.length === 0} title="Gửi đơn vị vận chuyển" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-primary text-white border-primary hover:bg-primary/90' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">local_shipping</span></button>
                            <button
                                type="button"
                                onClick={handleCancelDispatchOrders}
                                disabled={!selectedCancelDispatchState.canSubmit || cancelDispatchSubmitting}
                                title={
                                    selectedIds.length === 0
                                        ? 'Chọn đơn đã gửi vận chuyển để hủy'
                                        : selectedCancelDispatchState.canSubmit
                                            ? 'Hủy gửi vận chuyển'
                                            : (selectedCancelDispatchState.firstInvalidReason || 'Chỉ khả dụng khi toàn bộ đơn đã chọn đang ở trạng thái có thể rollback')
                                }
                                className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${
                                    selectedCancelDispatchState.canSubmit && !cancelDispatchSubmitting
                                        ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-600 hover:text-white'
                                        : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'
                                }`}
                            >
                                <span className={`material-symbols-outlined text-[18px] ${cancelDispatchSubmitting ? 'animate-refresh-spin' : ''}`}>
                                    {cancelDispatchSubmitting ? 'progress_activity' : 'undo'}
                                </span>
                            </button>
                            <button type="button" onClick={openQuickDispatchModal} disabled={selectedIds.length === 0} title="Gửi vận chuyển nhanh" className={`h-9 w-9 rounded-sm border flex items-center justify-center transition-all ${selectedIds.length > 0 ? 'bg-white text-primary border-primary/20 hover:bg-primary/5' : 'bg-white text-primary/30 border-primary/10 cursor-not-allowed'}`}><span className="material-symbols-outlined text-[18px]">flash_on</span></button>
                            </>
                        )}

                        {selectedIds.length > 0 && (
                            <div className="flex shrink-0 items-center gap-1 ml-1 pl-2 border-l border-primary/10">
                                <div className="inline-flex h-9 shrink-0 items-center overflow-hidden rounded-sm border border-primary/15 bg-primary/[0.03]">
                                    <button
                                        type="button"
                                        onClick={handleToggleSelectedOnly}
                                        className={`h-full px-2 text-[11px] font-bold whitespace-nowrap transition-colors ${showSelectedOnly ? 'text-primary' : 'text-primary/45 hover:text-primary'}`}
                                        title={showSelectedOnly ? 'Tắt chế độ chỉ xem đơn đã chọn' : 'Chỉ hiển thị các đơn đang chọn'}
                                        aria-pressed={showSelectedOnly}
                                    >
                                        {selectedIds.length} ĐH
                                    </button>
                                    <button onClick={handleClearSelectedOrders} className="flex h-full w-8 items-center justify-center border-l border-primary/10 text-primary/35 hover:text-brick" title="Hủy chọn"><span className="material-symbols-outlined text-[16px]">close</span></button>
                                </div>
                                {renderOrderSearch('relative w-[360px] shrink-0 xl:w-[420px] 2xl:w-[480px]', 'Tìm tên SP, mã SP')}
                                {isMainView && (
                                    renderBulkIconSelect({
                                        title: 'Đổi trạng thái cho đơn đã chọn',
                                        icon: 'published_with_changes',
                                        disabled: loading || orderStatuses.length === 0,
                                        onChange: (event) => {
                                            const nextStatus = event.target.value;
                                            event.target.value = '';
                                            handleBulkStatusUpdate(nextStatus);
                                        },
                                        children: (
                                            <>
                                                <option value="">Đổi trạng thái</option>
                                                {orderStatuses.map((status) => (
                                                    <option key={status.id || status.code} value={status.code}>{status.name}</option>
                                                ))}
                                            </>
                                        ),
                                    })
                                )}
                                {renderBulkIconSelect({
                                    title: 'Đổi nguồn cho đơn đã chọn',
                                    icon: 'source',
                                    disabled: loading,
                                    onChange: (event) => {
                                        const nextSource = event.target.value;
                                        event.target.value = '';
                                        handleBulkSourceUpdate(nextSource);
                                    },
                                    children: (
                                        <>
                                            <option value="">Đổi nguồn</option>
                                            {ORDER_SOURCE_OPTIONS.map((option) => (
                                                <option key={option.value} value={option.value}>{option.label}</option>
                                            ))}
                                        </>
                                    ),
                                })}
                                {renderBulkIconSelect({
                                    title: 'Đổi người quản lý cho đơn đã chọn',
                                    icon: 'manage_accounts',
                                    disabled: loading,
                                    onChange: (event) => {
                                        const nextProfitCenter = event.target.value;
                                        event.target.value = '';
                                        handleBulkProfitCenterUpdate(nextProfitCenter);
                                    },
                                    children: (
                                        <>
                                            <option value="">Đổi quản lý</option>
                                            <option value="__clear__">Chưa gắn quản lý</option>
                                            {profitCenters.map((center) => (
                                                <option key={center.id} value={center.id}>{formatProfitCenterLabel(center)}</option>
                                            ))}
                                        </>
                                    ),
                                })}
                            </div>
                        )}
                    </div>

                </div>
            </div>

            {canQuickSelect && quickSelectPanelOpen && (
                <div className="mb-4 overflow-hidden rounded-sm border border-primary/15 bg-white shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-primary/10 bg-primary/[0.03] px-4 py-3">
                        <div>
                            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-primary/40">Chọn nhanh đơn hoàn</div>
                            <div className="mt-1 text-[15px] font-black text-primary">Nhập mỗi dòng 1 mã, chỉ cần 5 ký tự hoặc số cuối của mã đơn</div>
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setQuickSelectPanelOpen(false)}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-primary/15 bg-white text-primary transition hover:bg-primary/5"
                                title="Ẩn bảng chọn nhanh"
                            >
                                <span className="material-symbols-outlined text-[18px]">close</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setQuickSelectInput('');
                                    setQuickSelectResult(null);
                                }}
                                className="h-9 rounded-sm border border-primary/15 bg-white px-3 text-[12px] font-black text-primary transition hover:bg-primary/5"
                            >
                                Xóa nội dung
                            </button>
                            {canQuickSelect && (
                                <button
                                    type="button"
                                    onClick={handleQuickSelect}
                                    disabled={quickSelectLoading}
                                    className="inline-flex h-9 items-center gap-2 rounded-sm bg-primary px-4 text-[12px] font-black text-white transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                    <span className={`material-symbols-outlined text-[18px] ${quickSelectLoading ? 'animate-refresh-spin' : ''}`}>{quickSelectLoading ? 'progress_activity' : 'playlist_add_check'}</span>
                                    {quickSelectLoading ? 'Đang dò...' : 'Dò và tick'}
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="grid gap-5 p-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
                        <div className="space-y-3">
                            <textarea
                                value={quickSelectInput}
                                onChange={(event) => setQuickSelectInput(event.target.value)}
                                placeholder={`12345\n67890\nA9B21`}
                                className="min-h-[220px] w-full rounded-sm border border-primary/15 bg-[#fbfcfe] p-3 text-[13px] font-semibold text-primary outline-none focus:border-primary"
                            />
                            <div className="flex flex-wrap items-center gap-3 text-[12px] text-primary/55">
                                <span>Tự dò trong đúng phạm vi bảng hiện tại, gồm cả các filter đang bật.</span>
                                <span className="rounded-full border border-primary/10 bg-primary/[0.04] px-2 py-1 text-[11px] font-black text-primary/70">
                                    {parseQuickSelectCodes(quickSelectInput).length} mã hợp lệ
                                </span>
                            </div>
                        </div>

                        <div className="space-y-4">
                            {quickSelectResult ? (
                                <>
                                    <div className="grid gap-3 sm:grid-cols-4">
                                        <div className="rounded-sm border border-primary/15 bg-primary/[0.04] px-4 py-3">
                                            <div className="text-[10px] font-black uppercase tracking-[0.14em] text-primary/45">Đã dò</div>
                                            <div className="mt-1 text-[24px] font-black text-primary">{formatNumber(quickSelectResult.summary?.submitted_count || 0)}</div>
                                        </div>
                                        <div className="rounded-sm border border-emerald-200 bg-emerald-50 px-4 py-3">
                                            <div className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-700/70">Tìm thấy</div>
                                            <div className="mt-1 text-[24px] font-black text-emerald-700">{formatNumber(quickSelectResult.summary?.matched_count || 0)}</div>
                                        </div>
                                        <div className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-3">
                                            <div className="text-[10px] font-black uppercase tracking-[0.14em] text-amber-700/70">Không thấy</div>
                                            <div className="mt-1 text-[24px] font-black text-amber-700">{formatNumber(quickSelectResult.summary?.missing_count || 0)}</div>
                                        </div>
                                        <div className="rounded-sm border border-rose-200 bg-rose-50 px-4 py-3">
                                            <div className="text-[10px] font-black uppercase tracking-[0.14em] text-rose-700/70">Bị trùng</div>
                                            <div className="mt-1 text-[24px] font-black text-rose-700">{formatNumber(quickSelectResult.summary?.duplicate_count || 0)}</div>
                                        </div>
                                    </div>

                                    {quickSelectResult.missing_codes?.length > 0 && (
                                        <div className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-4">
                                            <div className="text-[11px] font-black uppercase tracking-[0.14em] text-amber-700/80">Mã không tìm thấy</div>
                                            <div className="mt-3 flex flex-wrap gap-2">
                                                {quickSelectResult.missing_codes.map((code) => (
                                                    <span key={`missing-${code}`} className="rounded-sm border border-amber-200 bg-white px-2.5 py-1 text-[12px] font-black text-amber-700">
                                                        {code}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {quickSelectResult.duplicate_codes?.length > 0 ? (
                                        <div className="rounded-sm border border-rose-200 bg-rose-50 px-4 py-4">
                                            <div className="text-[11px] font-black uppercase tracking-[0.14em] text-rose-700/80">Mã đang trùng</div>
                                            <div className="mt-3 space-y-3">
                                                {quickSelectResult.duplicate_codes.map((duplicate) => (
                                                    <div key={`duplicate-${duplicate.code}`} className="rounded-sm border border-rose-200 bg-white p-3">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="rounded-sm bg-rose-50 px-2 py-1 text-[12px] font-black text-rose-700">{duplicate.code}</span>
                                                            <span className="text-[12px] font-semibold text-rose-700">
                                                                {duplicate.message || QUICK_SELECT_DUPLICATE_MESSAGE}
                                                            </span>
                                                        </div>
                                                        <div className="mt-3 space-y-2">
                                                            {(duplicate.matches || []).map((match) => (
                                                                <div key={`${duplicate.code}-${match.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-primary/10 bg-[#fbfcfe] px-3 py-2">
                                                                    <div className="min-w-0">
                                                                        <div className="text-[13px] font-black text-primary">{match.order_number}</div>
                                                                        <div className="mt-1 text-[12px] text-primary/55">{match.customer_name || 'Chưa có tên khách'}</div>
                                                                    </div>
                                                                    <span className="rounded-full border border-primary/10 bg-white px-2.5 py-1 text-[11px] font-black text-primary/70">
                                                                        {statusMap.get(String(match.status))?.name || match.status || '---'}
                                                                    </span>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="rounded-sm border border-emerald-200 bg-emerald-50 px-4 py-4 text-[13px] font-semibold text-emerald-700">
                                            Không có mã bị trùng trong phạm vi đang lọc.
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="flex h-full min-h-[220px] items-center justify-center rounded-sm border border-dashed border-primary/15 bg-[#fbfcfe] px-6 text-center text-[13px] text-primary/45">
                                    Dán danh sách mã đơn vào khung bên trái rồi bấm <span className="mx-1 font-black text-primary">Dò và tick</span>. Hệ thống sẽ tự chọn các đơn khớp duy nhất và báo rõ mã nào bị trùng hoặc không tìm thấy.
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {showFilters && tempFilters && (
                <div ref={filterRef} className="bg-white border border-primary/20 p-5 shadow-2xl mb-4 rounded-sm animate-in slide-in-from-top-4 duration-300 relative z-50 text-[#0F172A]">
                    <div className="flex justify-between items-center mb-6 pb-3 border-b border-primary/10">
                        <h4 className="font-bold text-primary flex items-center gap-2 text-[15px]"><span className="material-symbols-outlined text-[20px]">tune</span> Cấu hình bộ lọc đơn hàng</h4>
                        <div className="flex gap-4">
                            <button onClick={handleReset} className="text-[13px] font-bold text-primary/40 hover:text-brick transition-colors">Thiết lập lại</button>
                            <button onClick={applyFilters} className="bg-primary text-white px-8 py-2 rounded-sm font-bold text-[13px] hover:bg-primary/90 shadow-md transform active:scale-95 transition-all">Áp dụng bộ lọc</button>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-5 border-t border-l border-primary/10 rounded-sm overflow-hidden mb-6 bg-primary/[0.02]">
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Tên khách</label>
                            <input name="customer_name" type="text" className="w-full h-10 bg-white border border-primary/10 rounded-sm px-3 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary" value={tempFilters.customer_name} onChange={handleTempFilterChange} />
                        </div>
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Mã đơn</label>
                            <input name="order_number" type="text" className="w-full h-10 bg-white border border-primary/10 rounded-sm px-3 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary" value={tempFilters.order_number} onChange={handleTempFilterChange} />
                        </div>
                        {canViewCustomerPhone && (
                            <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                                <label className="text-[13px] font-medium text-stone-600">SĐT khách</label>
                                <input name="customer_phone" type="text" className="w-full h-10 bg-white border border-primary/10 rounded-sm px-3 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary" value={tempFilters.customer_phone} onChange={handleTempFilterChange} />
                            </div>
                        )}
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Trạng thái</label>
                            <div className="relative">
                                <div className="hidden">
                                <select name="status" className="w-full h-10 bg-white border border-primary/20 rounded-sm px-3 pr-8 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary cursor-pointer appearance-none" value={tempFilters.status[0] || ''} onChange={(e) => setTempFilters({ ...tempFilters, status: e.target.value ? [e.target.value] : [] })}>
                                    <option value="">Tất cả</option>
                                    {orderStatuses.map(s => <option key={s.id} value={s.code}>{s.name}</option>)}
                                </select>
                                </div>
                                <AdminMultiSelect
                                    className="w-full"
                                    compact
                                    portal
                                    options={orderStatuses}
                                    value={normalizeOrderListFilterValues(tempFilters.status)}
                                    onChange={handleTempStatusFilterChange}
                                    placeholder="Tat ca"
                                    searchPlaceholder="Tim trang thai..."
                                    emptyLabel="Khong co trang thai"
                                    getOptionValue={(option) => option.code}
                                    getOptionLabel={(option) => option.name}
                                    getSummaryText={({ placeholder, selectedCount, selectedLabels }) => {
                                        if (selectedCount === 0) {
                                            return placeholder;
                                        }

                                        if (selectedCount === 1) {
                                            return selectedLabels[0];
                                        }

                                        return `${selectedCount} trang thai da chon`;
                                    }}
                                />
                            </div>
                            {tempStatusFilters.length > 0 && (
                                <div className="order-status-temp-chip-list flex flex-wrap items-center gap-1.5">
                                    {tempStatusFilters.map(({ code, name }) => (
                                        <button
                                            key={code}
                                            type="button"
                                            onClick={() => handleTempStatusFilterRemove(code)}
                                            className="inline-flex max-w-full items-center gap-1 rounded-sm border border-primary/15 bg-primary/[0.04] px-2 py-1 text-[11px] font-bold text-primary transition hover:border-primary/35 hover:bg-primary/[0.08]"
                                            title={`Bá» tráº¡ng thÃ¡i ${name}`}
                                        >
                                            <span className="max-w-[140px] truncate">{name}</span>
                                            <span className="material-symbols-outlined text-[13px]">close</span>
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={clearTempStatusFilters}
                                        className="inline-flex items-center gap-1 rounded-sm border border-brick/20 bg-brick/5 px-2 py-1 text-[11px] font-black text-brick transition hover:bg-brick/10"
                                    >
                                        <span className="material-symbols-outlined text-[13px]">backspace</span>
                                        <span>Xoa het</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={clearTempStatusFilters}
                                        className="inline-flex items-center gap-1 rounded-sm border border-brick/20 bg-brick/5 px-2 py-1 text-[11px] font-black text-brick transition hover:bg-brick/10"
                                    >
                                        <span className="material-symbols-outlined text-[13px]">backspace</span>
                                        XÃ³a háº¿t
                                    </button>
                                </div>
                            )}
                        </div>
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Loại đơn</label>
                            <div className="relative">
                                <AdminMultiSelect
                                    className="w-full"
                                    compact
                                    portal
                                    options={ORDER_TYPE_OPTIONS}
                                    value={normalizeOrderTypeFilterValues(tempFilters.order_type)}
                                    onChange={(orderTypes) => setTempFilters((prev) => ({
                                        ...prev,
                                        order_type: normalizeOrderTypeFilterValues(orderTypes),
                                    }))}
                                    placeholder="Tất cả"
                                    searchPlaceholder="Tìm loại đơn..."
                                    emptyLabel="Không có loại đơn"
                                    getOptionValue={(option) => option.value}
                                    getOptionLabel={(option) => option.label}
                                />
                            </div>
                        </div>
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Người quản lý lãi lỗ</label>
                            <div className="relative">
                                <select
                                    name="profit_manager_id"
                                    value={tempFilters.profit_manager_id || ''}
                                    onChange={handleTempFilterChange}
                                    className="h-10 w-full cursor-pointer appearance-none rounded-sm border border-primary/20 bg-white px-3 pr-8 text-[13px] font-bold text-[#0F172A] outline-none focus:border-primary"
                                >
                                    <option value="">Tất cả người quản lý</option>
                                    <option value="unassigned">Chưa gắn người quản lý</option>
                                    {profitManagerOptions.map((manager) => (
                                        <option key={manager.id} value={manager.id}>{manager.name}</option>
                                    ))}
                                </select>
                                <span className="material-symbols-outlined pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[18px] text-primary/30">expand_more</span>
                            </div>
                        </div>
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Ngày đặt</label>
                            <div className="flex gap-2 items-center h-10">
                                <input name="created_at_from" type="date" className="flex-1 h-full bg-white border border-primary/10 rounded-sm px-2 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary cursor-pointer" value={tempFilters.created_at_from} onChange={handleTempFilterChange} />
                                <span className="text-primary/20">-</span>
                                <input name="created_at_to" type="date" className="flex-1 h-full bg-white border border-primary/10 rounded-sm px-2 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary cursor-pointer" value={tempFilters.created_at_to} onChange={handleTempFilterChange} />
                            </div>
                        </div>
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Đơn vị vận chuyển</label>
                            <div className="relative">
                                <select
                                    name="shipping_carrier_code"
                                    className="w-full h-10 bg-white border border-primary/20 rounded-sm px-3 pr-8 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary cursor-pointer appearance-none"
                                    value={tempFilters.shipping_carrier_code}
                                    onChange={handleTempFilterChange}
                                >
                                    <option value="">Tất cả</option>
                                    {connectedCarriers.map((carrier) => (
                                        <option key={carrier.carrier_code} value={carrier.carrier_code}>
                                            {carrier.carrier_name}
                                        </option>
                                    ))}
                                </select>
                                <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-primary/30 pointer-events-none text-[18px]">
                                    expand_more
                                </span>
                            </div>
                        </div>
                        {INVENTORY_SLIP_FILTERS.map(({ key, label, options }) => (
                            <div key={key} className="p-4 border-r border-b border-primary/10 space-y-1.5">
                                <label className="text-[13px] font-medium text-stone-600">{label}</label>
                                <div className="relative">
                                    <select
                                        name={key}
                                        className="w-full h-10 bg-white border border-primary/20 rounded-sm px-3 pr-8 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary cursor-pointer appearance-none"
                                        value={tempFilters[key]}
                                        onChange={handleTempFilterChange}
                                    >
                                        <option value="">Tất cả</option>
                                        {options.map((option) => (
                                            <option key={option.value} value={option.value}>
                                                {option.label}
                                            </option>
                                        ))}
                                    </select>
                                    <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-primary/30 pointer-events-none text-[18px]">
                                        expand_more
                                    </span>
                                </div>
                            </div>
                        ))}
                        <div className="p-4 border-r border-b border-primary/10 space-y-1.5">
                            <label className="text-[13px] font-medium text-stone-600">Ngày gửi vận chuyển</label>
                            <div className="flex gap-2 items-center h-10">
                                <input name="shipping_dispatched_from" type="date" className="flex-1 h-full bg-white border border-primary/10 rounded-sm px-2 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary cursor-pointer" value={tempFilters.shipping_dispatched_from} onChange={handleTempFilterChange} />
                                <span className="text-primary/20">-</span>
                                <input name="shipping_dispatched_to" type="date" className="flex-1 h-full bg-white border border-primary/10 rounded-sm px-2 text-[13px] font-bold text-[#0F172A] focus:outline-none focus:border-primary cursor-pointer" value={tempFilters.shipping_dispatched_to} onChange={handleTempFilterChange} />
                            </div>
                        </div>
                    </div>
                    {allAttributes.length > 0 && (
                        <div className="mt-8 pt-6 border-t border-primary/10">
                        <h5 className="text-[15px] font-bold text-[#0F172A] mb-4">Lọc theo thuộc tính</h5>
                            <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-5 border-t border-l border-primary/10 rounded-sm bg-primary/[0.02]">
                                {allAttributes.map((a) => (
                                    <div key={a.id} className="p-4 space-y-2.5 border-r border-b border-primary/10 relative">
                                        <label className="text-[11px] font-bold text-stone-500 uppercase tracking-[0.15em]">{a.name}</label>
                                        <div className="relative" data-attr-dropdown>
                                            <button
                                                onClick={() => setOpenAttrId(openAttrId === a.id ? null : a.id)}
                                                className={`w-full h-10 bg-white border rounded-sm px-3 pr-8 flex items-center transition-all ${openAttrId === a.id ? 'border-primary shadow-inner ring-1 ring-primary/5' : 'border-primary/20 hover:border-primary/40 shadow-sm'}`}
                                            >
                                                <span className="truncate text-[13px] font-bold text-primary">
                                                    {(tempFilters.attributes[a.id] || []).length > 0
                                                        ? `${a.name}: ${(tempFilters.attributes[a.id] || []).length}`
                                                        : `Chọn ${a.name}...`}
                                                </span>
                                                <span className={`material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-primary/30 transition-transform duration-300 ${openAttrId === a.id ? 'rotate-180' : ''}`}>
                                                    expand_more
                                                </span>
                                            </button>

                                            {openAttrId === a.id && (
                                                <div className="absolute top-[calc(100%+4px)] left-0 right-0 bg-white border border-primary/30 shadow-[0_10px_40px_-10px_rgba(0,0,0,0.3)] z-[1001] rounded-sm py-1.5 min-w-[200px] animate-in fade-in zoom-in-95 duration-200">
                                                    <div className="max-h-64 overflow-y-auto custom-scrollbar">
                                                        {(tempFilters.attributes[a.id] || []).length > 0 && (
                                                            <button
                                                                className="w-full px-3 py-2 text-left text-[11px] font-black text-brick hover:bg-brick/5 border-b border-primary/5 mb-1 uppercase tracking-widest flex items-center gap-2"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setTempFilters(prev => ({
                                                                        ...prev,
                                                                        attributes: { ...prev.attributes, [a.id]: [] }
                                                                    }));
                                                                }}
                                                            >
                                                                <span className="material-symbols-outlined text-[16px]">backspace</span>
                                    Xóa các mục đã chọn
                                                            </button>
                                                        )}
                                                        {a.options?.length > 0 ? (
                                                            a.options.map(opt => (
                                                                <label
                                                                    key={opt.id}
                                                                    className="px-3 py-2.5 hover:bg-primary/5 cursor-pointer flex items-center gap-3 group transition-colors select-none"
                                                                    onClick={(e) => e.stopPropagation()}
                                                                >
                                                                    <div className="relative flex items-center">
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={(tempFilters.attributes[a.id] || []).includes(opt.value)}
                                                                            onChange={() => handleTempAttributeFilterChange(a.id, opt.value)}
                                                                            className="w-4 h-4 accent-primary cursor-pointer rounded-sm border-2 border-primary/20"
                                                                        />
                                                                    </div>
                                                                    <span className={`text-[13px] transition-all ${(tempFilters.attributes[a.id] || []).includes(opt.value) ? 'font-bold text-primary' : 'text-stone-600'}`}>
                                                                        {opt.value}
                                                                    </span>
                                                                </label>
                                                            ))
                                                        ) : (
                        <div className="px-4 py-6 text-center text-stone-400 italic text-[12px]">Không có dữ liệu</div>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {isReturnFollowupView ? (
                <OrderReturnFollowupPanel
                    statusMap={statusMap}
                    onOpenOrder={openOrderEditor}
                    refreshToken={returnFollowupRefreshKey}
                    searchTerms={activeSearchTerms}
                />
            ) : (
                <>
                    {isReturnWorkbenchView && (
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-amber-200 bg-amber-50 px-4 py-3">
                            <div>
                                <div className="text-[10px] font-black uppercase tracking-[0.16em] text-amber-700/75">Mục tạm hoàn</div>
                                <div className="mt-1 text-[14px] font-black text-amber-900">
                                    {workbenchOrderCount > 0
                                        ? `Đang giữ ${formatNumber(workbenchOrderCount)} đơn để xử lý hoàn nhanh.`
                                        : 'Mục tạm đang trống. Chọn đơn ở bảng chính rồi bấm “Đưa vào mục tạm”.'}
                                </div>
                            </div>
                            {workbenchOrderCount > 0 && (
                                <button
                                    type="button"
                                    onClick={handleClearReturnWorkbench}
                                    className="inline-flex h-9 items-center gap-2 rounded-sm border border-amber-300 bg-white px-3 text-[12px] font-black text-amber-800 transition hover:bg-amber-600 hover:text-white"
                                >
                                    <span className="material-symbols-outlined text-[18px]">inbox_customize</span>
                                    Làm trống mục tạm
                                </button>
                            )}
                        </div>
                    )}

                    {activeCount() > 0 && (
                        <div className="flex flex-wrap items-center gap-2 mb-4 bg-primary/5 p-2 border border-primary/10 rounded-sm animate-in fade-in duration-300">
                            <span className="text-[13px] font-bold text-primary px-1 mr-1 border-r border-primary/20 flex items-center gap-1.5"><span className="material-symbols-outlined text-[16px]">filter_list</span>Đang lọc:</span>
                            {routeReportScope?.scope_label && (
                                <div className="bg-white border border-emerald-300 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-emerald-700/70">{routeReportScope.source_label || 'Báo cáo tháng'}:</span>
                                    <span className="text-[13px] font-bold text-emerald-900">{routeReportScope.scope_label}</span>
                                    <button onClick={handleReset} className="text-emerald-700/60 hover:text-brick">
                                        <span className="material-symbols-outlined text-[14px]">close</span>
                                    </button>
                                </div>
                            )}
                            {isOutsideDeliveryUnpaidFilterActive && (
                                <div className="bg-white border border-orange-300 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="material-symbols-outlined text-[15px] text-orange-600">local_shipping</span>
                                    <span className="text-[11px] text-orange-700/75">Ship ngoài chưa trả:</span>
                                    <span className="text-[13px] font-bold text-orange-700">{formatNumber(orderSummary.order_count)} đơn</span>
                                    <span className="text-[11px] font-bold text-orange-500">|</span>
                                    <span className="text-[13px] font-black text-brick">{formatMoney(orderSummary.total_price)}</span>
                                    <button onClick={() => removeFilter(OUTSIDE_DELIVERY_UNPAID_FILTER_KEY)} className="text-orange-700/50 hover:text-brick">
                                        <span className="material-symbols-outlined text-[14px]">close</span>
                                    </button>
                                </div>
                            )}
                            {filters.order_ids?.length > 0 && (
                                <div className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">{routeOrderScope.batchReturnDocumentNumber ? 'Đơn nguồn:' : 'Chọn nhanh:'}</span>
                                    <span className="text-[13px] font-bold text-[#0F172A]">
                                        {routeOrderScope.batchReturnDocumentNumber || `${formatNumber(filters.order_ids.length)} đơn đã khoanh`}
                                    </span>
                                    <span className="text-[11px] font-bold text-primary/45">{formatNumber(filters.order_ids.length)} đơn</span>
                                    <button onClick={() => removeFilter('order_ids')} className="text-primary/40 hover:text-brick">
                                        <span className="material-symbols-outlined text-[14px]">close</span>
                                    </button>
                                </div>
                            )}
                            {activeStatusFilters.length > 0 && (
                                <div className="order-status-active-filter bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Trạng thái:</span>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {activeStatusFilters.map(({ code, name }) => (
                                            <span key={code} className="inline-flex items-center gap-1 rounded-sm border border-primary/15 bg-primary/[0.04] px-2 py-1">
                                                <span className="text-[12px] font-bold text-[#0F172A]">{name}</span>
                                                <button type="button" onClick={() => removeFilter('status', code)} className="text-primary/40 hover:text-brick">
                                                    <span className="material-symbols-outlined text-[14px]">close</span>
                                                </button>
                                            </span>
                                        ))}
                                    </div>
                                    <button type="button" onClick={() => removeFilter('status')} className="text-[11px] font-bold text-brick hover:text-brick/80">Xoa het</button>
                                    <button type="button" onClick={() => removeFilter('status')} className="text-[11px] font-bold text-brick hover:text-brick/80">XÃ³a háº¿t</button>
                                </div>
                            )}
                            {activeStatusExcludeFilters.length > 0 && (
                                <div className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Loại trừ trạng thái:</span>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {activeStatusExcludeFilters.map(({ code, name }) => (
                                            <span key={code} className="inline-flex items-center gap-1 rounded-sm border border-amber-200 bg-amber-50 px-2 py-1">
                                                <span className="text-[12px] font-bold text-[#0F172A]">{name}</span>
                                                <button type="button" onClick={() => removeFilter('status_exclude', code)} className="text-primary/40 hover:text-brick">
                                                    <span className="material-symbols-outlined text-[14px]">close</span>
                                                </button>
                                            </span>
                                        ))}
                                    </div>
                                    <button type="button" onClick={() => removeFilter('status_exclude')} className="text-[11px] font-bold text-brick hover:text-brick/80">Xóa hết</button>
                                </div>
                            )}
                            {filters.customer_name && (
                                <div className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Khách:</span>
                                    <span className="text-[13px] font-bold text-[#0F172A]">{filters.customer_name}</span>
                                    <button onClick={() => removeFilter('customer_name')} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                </div>
                            )}
                            {filters.order_type?.length > 0 && (
                                <div className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Loại đơn:</span>
                                    <span className="text-[13px] font-bold text-[#0F172A]">
                                        {normalizeOrderTypeFilterValues(filters.order_type).map((type) => getOrderTypeMeta(type).label).join(', ')}
                                    </span>
                                    <button onClick={() => removeFilter('order_type')} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                </div>
                            )}
                            {filters.profit_manager_id && (
                                <div className="flex items-center gap-2 rounded-sm border border-primary/30 bg-white px-2 py-1 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Người quản lý:</span>
                                    <span className="text-[13px] font-bold text-[#0F172A]">{activeProfitManagerLabel}</span>
                                    <button onClick={() => removeFilter('profit_manager_id')} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                </div>
                            )}
                            {(filters.created_at_from || filters.created_at_to) && (
                                <div className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Ngày:</span>
                                    <span className="text-[13px] font-bold text-[#0F172A]">{filters.created_at_from || '?'} → {filters.created_at_to || '?'}</span>
                                    <button onClick={() => removeFilter('date')} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                </div>
                            )}
                            {filters.shipping_carrier_code && (
                                <div className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Vận chuyển:</span>
                                    <span className="text-[13px] font-bold text-[#0F172A]">{carrierMap.get(String(filters.shipping_carrier_code))?.carrier_name || filters.shipping_carrier_code}</span>
                                    <button onClick={() => removeFilter('shipping_carrier_code')} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                </div>
                            )}
                            {INVENTORY_SLIP_FILTERS.map(({ key, label, options }) => (
                                filters[key] ? (
                                    <div key={key} className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                        <span className="text-[11px] text-primary/40">{label}:</span>
                                        <span className="text-[13px] font-bold text-[#0F172A]">{options.find((option) => option.value === filters[key])?.label || filters[key]}</span>
                                        <button onClick={() => removeFilter(key)} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                    </div>
                                ) : null
                            ))}
                            {(filters.shipping_dispatched_from || filters.shipping_dispatched_to) && (
                                <div className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                    <span className="text-[11px] text-primary/40">Ngày gửi VC:</span>
                                    <span className="text-[13px] font-bold text-[#0F172A]">{filters.shipping_dispatched_from || '?'} → {filters.shipping_dispatched_to || '?'}</span>
                                    <button onClick={() => removeFilter('shipping_date')} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                </div>
                            )}
                            {filters.attributes && Object.entries(filters.attributes).map(([id, v]) => {
                                if (!v) return null;
                                const a = attributeMap.get(parseInt(id, 10));
                                return (
                                    <div key={id} className="bg-white border border-primary/30 px-2 py-1 rounded-sm flex items-center gap-2 shadow-sm">
                                        <span className="text-[11px] text-primary/40">{a?.name}:</span>
                                        <span className="text-[13px] font-bold text-[#0F172A]">{v}</span>
                                        <button onClick={() => removeFilter('attributes', { attrId: id })} className="text-primary/40 hover:text-brick"><span className="material-symbols-outlined text-[14px]">close</span></button>
                                    </div>
                                );
                            })}
                            <button onClick={handleReset} className="ml-auto text-[13px] font-bold text-brick hover:underline px-2 pr-1 border-primary/20">Xóa tất cả bộ lọc</button>
                        </div>
                    )}

            {showColumnSettings && <div ref={columnSettingsRef}><TableColumnSettingsPanel availableColumns={availableColumns} visibleColumns={visibleColumns} toggleColumn={toggleColumn} setAvailableColumns={setAvailableColumns} resetDefault={resetDefault} saveAsDefault={saveAsDefault} onClose={() => setShowColumnSettings(false)} storageKey={orderColumnStorageKey} /></div>}

            <div className="relative flex-1 space-y-3 lg:hidden">
                {orders.length === 0 && !loading ? (
                    <div className="rounded-[24px] border border-dashed border-primary/15 bg-white px-5 py-12 text-center shadow-sm">
                        <div className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/35">{emptyTitle}</div>
                        <div className="mt-2 text-[14px] font-semibold text-primary/55">{emptyDescription}</div>
                    </div>
                ) : (
                    orders.map((o) => {
                        const isDraftRow = isDraftOrder(o.order_kind);
                        const statusName = isDraftRow ? 'Đơn nháp' : (statusMap.get(String(o.status))?.name || o.status);
                        const dateDisplay = formatDateTimeParts(getOrderDisplayTimestamp(o));
                        const isFocusedRouteRow = Number(o.id) === Number(routeOrderScope.focusOrderId);
                        const itemPreview = Array.isArray(o.items) ? o.items.slice(0, 2) : [];
                        const remainingItemCount = Math.max((o.items?.length || 0) - itemPreview.length, 0);
                        const addressText = String(o.shipping_address || [o.ward, o.province].filter(Boolean).join(', ') || '').trim();
                        const trackingCode = o.shipping_tracking_code || o.active_shipment?.carrier_tracking_code || '';
                        const shippingFee = resolveOrderInternalShippingFee(o);
                        const sourceMeta = getOrderSourceMeta(o.source);

                        return (
                            <div
                                key={o.id}
                                data-order-row-id={o.id}
                                onClick={() => { if (!isTrashView) openOrderEditor(o.id); }}
                                className={`rounded-[24px] border px-4 py-4 shadow-[0_18px_45px_-32px_rgba(15,23,42,0.38)] transition-all ${
                                    isFocusedRouteRow
                                        ? 'border-amber-200 bg-amber-50'
                                        : selectedIds.includes(o.id)
                                            ? 'border-primary/20 bg-primary/[0.05]'
                                            : 'border-primary/10 bg-white'
                                }`}
                            >
                                <div className="flex items-start gap-3">
                                    <label className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-primary/10 bg-white" onClick={(event) => event.stopPropagation()}>
                                        <input
                                            type="checkbox"
                                            checked={selectedIds.includes(o.id)}
                                            onClick={(event) => event.stopPropagation()}
                                            onChange={() => toggleSelectOrder(o.id)}
                                            className="size-4 accent-primary"
                                            aria-label={`Chọn đơn ${o.order_number}`}
                                        />
                                    </label>

                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <div className="truncate text-[15px] font-black text-primary">{o.order_number}</div>
                                                    <button
                                                        type="button"
                                                        onClick={(event) => handleCopy(o.order_number, event)}
                                                        className="inline-flex size-7 items-center justify-center rounded-full border border-primary/10 bg-white text-primary/55 transition-all hover:border-primary/25 hover:text-primary"
                                                    >
                                                        <span className="material-symbols-outlined text-[15px]">{copiedText === o.order_number ? 'check' : 'content_copy'}</span>
                                                    </button>
                                                </div>
                                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                                    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${ORDER_TYPE_BADGE_CLASSNAMES[normalizeOrderType(o.order_type)] || ORDER_TYPE_BADGE_CLASSNAMES[ORDER_TYPE_STANDARD]}`}>
                                                        {getOrderTypeMeta(o.order_type).shortLabel}
                                                    </span>
                                                    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${getOrderSourceBadgeClassName(sourceMeta.value)}`}>
                                                        {sourceMeta.label}
                                                    </span>
                                                    {isSpecialOrderType(o.order_type) && (
                                                        <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${getPartialReturnStatusBadgeClassName(o.return_status)}`}>
                                                            {getSupplementReturnStatusLabel(o.return_status)}
                                                        </span>
                                                    )}
                                                    <AdminStatusBadge
                                                        label={statusName}
                                                        color={isDraftRow ? DRAFT_ORDER_STATUS_COLOR : statusMap.get(String(o.status))?.color}
                                                        className="text-[10px] font-black shadow-sm"
                                                    />
                                                </div>
                                            </div>

                                            <div className="shrink-0 text-right">
                                                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-primary/35">Tổng tiền</div>
                                                <div className="mt-1 text-[18px] font-black leading-none text-brick">{formatMoney(o.total_price || 0)}</div>
                                                {canViewCost && (
                                                    <div className="mt-1 whitespace-nowrap text-[11px] font-bold text-sky-700/80">Giá vốn nhập {formatMoney(getOrderCostTotalValue(o))}</div>
                                                )}
                                                <div className="mt-1 whitespace-nowrap text-[11px] font-bold text-primary/55">Phí ship {formatMoney(shippingFee)}</div>
                                                <div className="mt-1 text-[11px] font-semibold text-primary/45">{dateDisplay.date}</div>
                                            </div>
                                        </div>

                                        <div className="mt-4 rounded-[18px] bg-[#f8fbff] px-3 py-3">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <div className="truncate text-[14px] font-black text-primary">{o.customer_name || 'Khách lẻ'}</div>
                                                    {canViewCustomerPhone && (
                                                        <div className={`mt-1 truncate text-[13px] font-black ${getOrderCustomerPhoneTextClass(o)}`}>{o.customer_phone || 'Chưa có số điện thoại'}</div>
                                                    )}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={(event) => handleCopy((canViewCustomerPhone ? o.customer_phone : '') || o.customer_name || '', event)}
                                                    disabled={!((canViewCustomerPhone ? o.customer_phone : '') || o.customer_name)}
                                                    className="inline-flex h-9 items-center justify-center gap-2 rounded-full border border-primary/10 bg-white px-3 text-[11px] font-black uppercase tracking-[0.12em] text-primary transition-all hover:border-primary/25 hover:bg-primary/[0.03] disabled:cursor-not-allowed disabled:opacity-40"
                                                >
                                                    <span className="material-symbols-outlined text-[16px]">{copiedText === ((canViewCustomerPhone ? o.customer_phone : '') || o.customer_name || '') ? 'check' : 'content_copy'}</span>
                                                    Copy KH
                                                </button>
                                            </div>
                                            {addressText && (
                                                <div className="mt-2 flex items-start justify-between gap-2">
                                                    <div className="min-w-0 text-[12px] font-semibold leading-relaxed text-primary/60">{addressText}</div>
                                                    <button
                                                        type="button"
                                                        onClick={(event) => handleCopy(addressText, event)}
                                                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/10 bg-white text-primary/50 transition-all hover:border-primary/25 hover:text-primary"
                                                    >
                                                        <span className="material-symbols-outlined text-[15px]">{copiedText === addressText ? 'check' : 'content_copy'}</span>
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        <div className="mt-3 rounded-[18px] border border-primary/10 bg-white px-3 py-3">
                                            <div className="flex items-center justify-between gap-3">
                                                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-primary/40">Sản phẩm trong đơn</div>
                                                <div className="text-[11px] font-black text-primary/55">{formatNumber(o.items?.length || 0)} dòng</div>
                                            </div>
                                            <div className="mt-2 space-y-2">
                                                {itemPreview.map((item, itemIndex) => {
                                                    const itemName = getOrderItemDisplayName(item, 'Sản phẩm');
                                                    const itemSku = getOrderItemDisplaySku(item, '');
                                                    return (
                                                        <div key={`${o.id}-mobile-item-${itemIndex}`} className="flex items-start gap-2">
                                                            <span className="inline-flex min-w-[34px] items-center justify-center rounded-full bg-orange-50 px-2 py-1 text-[10px] font-black text-orange-700">
                                                                {formatOrderItemQuantity(item.quantity)}x
                                                            </span>
                                                            <div className="min-w-0 flex-1">
                                                                <div className={`truncate text-[13px] font-bold ${matchesAnySearchKeyword(itemName, itemSku) ? 'text-primary' : 'text-primary/75'}`}>{itemName}</div>
                                                                {itemSku && <div className="mt-0.5 truncate text-[11px] font-black text-orange-700/70">{itemSku}</div>}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                                {remainingItemCount > 0 && (
                                                    <div className="text-[11px] font-black uppercase tracking-[0.12em] text-primary/40">
                                                        +{remainingItemCount} sản phẩm khác
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {(trackingCode || o.shipping_carrier_name || o.active_shipment?.carrier_name) && (
                                            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[18px] border border-primary/10 bg-primary/[0.03] px-3 py-2">
                                                {(o.shipping_carrier_name || o.active_shipment?.carrier_name) && (
                                                    <span className="text-[11px] font-black text-primary/60">{o.shipping_carrier_name || o.active_shipment?.carrier_name}</span>
                                                )}
                                                {trackingCode && (
                                                    <button
                                                        type="button"
                                                        onClick={(event) => handleCopy(trackingCode, event)}
                                                        className="inline-flex items-center gap-2 rounded-full border border-primary/10 bg-white px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-primary transition-all hover:border-primary/25 hover:bg-primary/[0.03]"
                                                    >
                                                        <span className="material-symbols-outlined text-[15px]">{copiedText === trackingCode ? 'check' : 'content_copy'}</span>
                                                        {trackingCode}
                                                    </button>
                                                )}
                                            </div>
                                        )}

                                        <div className={`mt-4 grid gap-2 ${isTrashView ? 'grid-cols-1' : 'grid-cols-3'}`}>
                                            {!isTrashView && (
                                                <button
                                                    type="button"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        openOrderEditor(o.id);
                                                    }}
                                                    title={isDraftRow ? 'Mở nháp' : 'Mở đơn'}
                                                    aria-label={isDraftRow ? 'Mở nháp' : 'Mở đơn'}
                                                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[16px] bg-primary px-2 text-white transition-all hover:bg-primary/90"
                                                >
                                                    <span className="material-symbols-outlined text-[18px]">{isDraftRow ? 'edit_note' : 'open_in_new'}</span>
                                                </button>
                                            )}
                                            {!isTrashView && (
                                                <button
                                                    type="button"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        openOrderEditor(o.id);
                                                    }}
                                                    title="Mở đơn để chọn sản phẩm đổi nhóm"
                                                    aria-label="Mở đơn để chọn sản phẩm đổi nhóm"
                                                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[16px] border border-sky-200 bg-sky-50 px-2 text-sky-700 transition-all hover:bg-sky-600 hover:text-white"
                                                >
                                                    <span className="material-symbols-outlined text-[18px]">category</span>
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    openWarehousePickingReplacementModal([o.id]);
                                                }}
                                                disabled={warehousePickingReplacementLoading || warehousePickingReplacementSaving}
                                                title="Đổi khi nhặt hàng"
                                                aria-label="Đổi khi nhặt hàng"
                                                className={`inline-flex min-h-[44px] w-full items-center justify-center rounded-[16px] border px-2 transition-all ${
                                                    !warehousePickingReplacementLoading && !warehousePickingReplacementSaving
                                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white'
                                                        : 'border-primary/10 bg-white text-primary/30'
                                                }`}
                                            >
                                                <span className={`material-symbols-outlined text-[18px] ${warehousePickingReplacementLoading ? 'animate-refresh-spin' : ''}`}>
                                                    {warehousePickingReplacementLoading ? 'progress_activity' : 'inventory_2'}
                                                </span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })
                )}

                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center rounded-[24px] bg-white/65">
                        <div className="h-9 w-9 rounded-full border-4 border-primary/10 border-t-primary animate-refresh-spin"></div>
                    </div>
                )}
            </div>

            <div className="relative hidden flex-1 overflow-auto rounded-sm border border-primary/10 bg-white shadow-xl table-scrollbar lg:block">
                <table className="text-left border-collapse table-fixed min-w-full admin-text-13" style={{ width: `${totalTableWidth}px` }}>
                    <thead className="admin-table-header sticky top-0 z-20 shadow-sm border-b border-primary/10">
                        <tr>
                            <th className="p-3 w-12 admin-table-header border border-primary/20 sticky-col-0">
                                <label className="flex items-center justify-center text-primary font-black">
                                    <input aria-label="Chọn tất cả đơn hàng" type="checkbox" checked={areAllVisibleOrdersSelected} onChange={toggleSelectAll} className="size-4 accent-primary" />
                                </label>
                            </th>
                            {renderedColumns.map((c, i) => (
                                <th key={c.id} draggable onDragStart={(e) => handleHeaderDragStart(e, i)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => handleHeaderDrop(e, i)} onDoubleClick={() => handleSort(c.id)} className={`px-3 py-2.5 border border-primary/10 cursor-move hover:bg-primary/5 relative group ${c.id === 'order_number' ? 'sticky-col-1' : ''}`} style={{ width: columnWidths[c.id] || c.minWidth }}>
                                    <div className={`flex items-center gap-1.5 ${c.align === 'center' ? 'justify-center' : c.align === 'right' ? 'justify-end' : ''}`}><span className="material-symbols-outlined text-[14px] opacity-20 group-hover:opacity-100 text-primary">drag_indicator</span><span className={`text-primary font-black ${shouldStackColumnLabel(c.id) ? 'leading-[1.05]' : 'truncate'}`}>{shouldStackColumnLabel(c.id) ? <span className="flex flex-col"><span className="whitespace-nowrap">{getCompactColumnLabelLines(c.id, c.label)[0]}</span><span className="whitespace-nowrap">{getCompactColumnLabelLines(c.id, c.label)[1]}</span></span> : c.label}</span><SortIndicator colId={c.id === 'customer' ? 'customer_name' : c.id} sortConfig={sortConfig} /></div>
                                    <div onMouseDown={(e) => handleColumnResize(c.id, e)} className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary/20 transition-colors" />
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {orders.length === 0 && !loading ? (
                            <tr>
                                <td colSpan={renderedColumns.length + 1} className="p-12 text-center">
                                    <div className="flex flex-col items-center gap-2 text-primary/40">
                                        <span className="material-symbols-outlined text-[48px]">inventory_2</span>
                                        <p className="font-bold text-[15px]">{emptyTitle}</p>
                                        <p className="text-[13px]">{emptyDescription}</p>
                                    </div>
                                </td>
                            </tr>
                        ) : (
                            orders.map(o => {
                                const isFocusedRouteRow = Number(o.id) === Number(routeOrderScope.focusOrderId);

                                return (
                                <tr
                                    key={o.id}
                                    data-order-row-id={o.id}
                                    onDoubleClick={() => { if (!isTrashView) openOrderEditor(o.id); }}
                                    onClick={() => toggleSelectOrder(o.id)}
                                    className={`transition-all group cursor-pointer ${
                                        isFocusedRouteRow
                                            ? 'bg-amber-50 hover:bg-amber-100'
                                            : (selectedIds.includes(o.id) ? 'bg-primary/10' : 'hover:bg-primary/5')
                                    }`}
                                >
                                    <td className="p-3 w-12 border border-primary/20 sticky-col-0 group-hover:bg-primary/5 transition-colors">
                                        <div className="flex items-center">
                                            <input
                                                type="checkbox"
                                                checked={selectedIds.includes(o.id)}
                                                onClick={(e) => e.stopPropagation()}
                                                onChange={() => toggleSelectOrder(o.id)}
                                                className="size-4 accent-primary cursor-pointer"
                                                aria-label={`Chọn đơn ${o.order_number}`}
                                            />
                                        </div>
                                    </td>
                                    {renderedColumns.map(c => {
                                        const cs = { width: columnWidths[c.id] || c.minWidth };
                                        if (c.id === 'order_number') return (
                                            <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 sticky-col-1 font-mono font-bold text-primary group transition-colors">
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="min-w-0 flex flex-col">
                                                        <span className="truncate">{o.order_number}</span>
                                                        <span className={`mt-1 inline-flex w-fit items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-black uppercase tracking-[0.12em] ${ORDER_TYPE_BADGE_CLASSNAMES[normalizeOrderType(o.order_type)] || ORDER_TYPE_BADGE_CLASSNAMES[ORDER_TYPE_STANDARD]}`}>
                                                            {getOrderTypeMeta(o.order_type).shortLabel}
                                                        </span>
                                                        {isSpecialOrderType(o.order_type) && (
                                                            <span className={`mt-1 inline-flex w-fit items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-black uppercase tracking-[0.12em] ${getPartialReturnStatusBadgeClassName(o.return_status)}`}>
                                                                {getSupplementReturnStatusLabel(o.return_status)}
                                                            </span>
                                                        )}
                                                        {isFocusedRouteRow && (
                                                            <span className="mt-1 inline-flex w-fit items-center rounded-sm border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-[0.12em] text-amber-800">
                                                                Đang xem
                                                            </span>
                                                        )}
                                                    </div>
                                                    <button onClick={(e) => handleCopy(o.order_number, e)} className={`opacity-0 group-hover:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === o.order_number ? 'text-green-500 opacity-100' : 'text-primary/20'}`}><span className="material-symbols-outlined text-[14px]">{copiedText === o.order_number ? 'check' : 'content_copy'}</span></button>
                                                </div>
                                            </td>
                                        );
                                        if (c.id === 'customer') return (
                                            <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 group/customer_cell relative">
                                                <div className="flex flex-col">
                                                    <div className="flex items-center justify-between group/name_c">
                                                        <span className="font-bold text-[#111] truncate" title={o.customer_name || undefined}>{o.customer_name}</span>
                                                        <button onClick={(e) => { e.stopPropagation(); handleCopy(o.customer_name, e); }} className={`opacity-0 group-hover/name_c:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === o.customer_name ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                            <span className="material-symbols-outlined text-[14px]">{copiedText === o.customer_name ? 'check' : 'content_copy'}</span>
                                                        </button>
                                                    </div>
                                                    {canViewCustomerPhone && (
                                                        <div className="flex items-center justify-between group/phone_c">
                                                            <span className={`text-[13px] font-black truncate ${getOrderCustomerPhoneTextClass(o)}`}>{o.customer_phone}</span>
                                                            <button onClick={(e) => { e.stopPropagation(); handleCopy(o.customer_phone, e); }} className={`opacity-0 group-hover/phone_c:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === o.customer_phone ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                                <span className="material-symbols-outlined text-[12px]">{copiedText === o.customer_phone ? 'check' : 'content_copy'}</span>
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </td>
                                        );
                                        if (c.id === 'source') {
                                            const sourceMeta = getOrderSourceMeta(o.source);
                                            const hasCustomSource = !ORDER_SOURCE_OPTIONS.some((option) => option.value === sourceMeta.value);
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20">
                                                    <select
                                                        value={sourceMeta.value}
                                                        disabled={isTrashView || sourceUpdatingOrderId === o.id}
                                                        onClick={(event) => event.stopPropagation()}
                                                        onMouseDown={(event) => event.stopPropagation()}
                                                        onChange={(event) => handleOrderSourceChange(o, event.target.value)}
                                                        className={`h-8 w-full rounded-sm border px-2 text-[12px] font-black outline-none transition-all disabled:cursor-not-allowed disabled:opacity-60 ${getOrderSourceBadgeClassName(sourceMeta.value)}`}
                                                        title="Đổi nguồn đơn"
                                                    >
                                                        {hasCustomSource && <option value={sourceMeta.value}>{sourceMeta.label}</option>}
                                                        {ORDER_SOURCE_OPTIONS.map((option) => (
                                                            <option key={option.value} value={option.value}>{option.label}</option>
                                                        ))}
                                                    </select>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'profit_center') {
                                            const center = o.profit_center
                                                || o.profitCenter
                                                || profitCenterById.get(String(o.profit_center_id || ''));
                                            const label = formatProfitCenterLabel(center);
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary">
                                                    <span className={`block truncate text-[12px] font-bold ${label ? '' : 'text-primary/35'}`} title={label || undefined}>
                                                        {label || 'Chưa gắn'}
                                                    </span>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'province') return (
                                            <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 group/province_cell relative text-primary font-bold">
                                                <div className="flex items-center justify-between">
                                                    <span className="truncate">{o.province || '-'}</span>
                                                    {o.province && <button onClick={(e) => { e.stopPropagation(); handleCopy(o.province, e); }} className={`opacity-0 group-hover/province_cell:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === o.province ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                        <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                    </button>}
                                                </div>
                                            </td>
                                        );
                                        if (c.id === 'ward') return (
                                            <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 group/ward_cell relative text-primary font-bold">
                                                <div className="flex items-center justify-between">
                                                    <span className="truncate">{o.ward || '-'}</span>
                                                    {o.ward && <button onClick={(e) => { e.stopPropagation(); handleCopy(o.ward, e); }} className={`opacity-0 group-hover/ward_cell:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === o.ward ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                        <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                    </button>}
                                                </div>
                                            </td>
                                        );
                                        if (c.id === 'shipping_address') {
                                            const addressValue = String(o.shipping_address || '-').trim() || '-';
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary font-black italic group/address relative">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="truncate" title={addressValue !== '-' ? addressValue : undefined}>{addressValue}</span>
                                                        {addressValue !== '-' && <button onClick={(e) => { e.stopPropagation(); handleCopy(addressValue, e); }} className={`opacity-0 group-hover/address:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === addressValue ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                            <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                        </button>}
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'items') {
                                            const rawItems = o.items || [];
                                            const hasMany = rawItems.length > 2;

                                            // Smart re-ordering based on search query
                                            let itemsToShow = [...rawItems];
                                            if (normalizedActiveSearchTerms.length > 0) {
                                                const matches = itemsToShow.filter(item => {
                                                    const name = getOrderItemDisplayName(item, '').toLowerCase();
                                                    const sku = getOrderItemDisplaySku(item, '').toLowerCase();
                                                    return normalizedActiveSearchTerms.some((term) => name.includes(term) || sku.includes(term));
                                                });
                                                const nonMatches = itemsToShow.filter(item => {
                                                    const name = getOrderItemDisplayName(item, '').toLowerCase();
                                                    const sku = getOrderItemDisplaySku(item, '').toLowerCase();
                                                    return !normalizedActiveSearchTerms.some((term) => name.includes(term) || sku.includes(term));
                                                });
                                                itemsToShow = [...matches, ...nonMatches];
                                            }

                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 align-top group/item_cell">
                                                    <div className="relative">
                                                        <div className={`max-h-[110px] min-h-0 overflow-y-auto custom-scrollbar space-y-3 ${hasMany ? 'pr-8 pb-9' : 'pr-1'}`}>
                                                            {itemsToShow.map((item, idx) => {
                                                                const itemName = getOrderItemDisplayName(item, '...');
                                                                const itemSku = getOrderItemDisplaySku(item, '');

                                                                // Check if this item is a match to highlight
                                                                const isMatch = matchesAnySearchKeyword(itemName, itemSku);

                                                                const skuToneClass = isMatch ? 'text-orange-600' : 'text-orange-600/60';
                                                                const itemNameClass = isMatch ? 'font-black text-primary' : 'font-bold text-primary';

                                                                return (
                                                                    <div key={idx} className="flex items-start gap-2.5 relative">
                                                                        <div className="shrink-0 mt-0.5 w-10">
                                                                            <div className="flex h-6 min-w-[34px] items-center justify-center rounded-sm border border-orange-200 bg-orange-50 px-1.5 text-[12px] font-black leading-none text-orange-600">
                                                                                {formatOrderItemQuantity(item.quantity)}x
                                                                            </div>
                                                                        </div>
                                                                        <div className="flex-1 min-w-0">
                                                                            <div className="flex items-center gap-1.5 group/name">
                                                                                <span className={`truncate text-[13px] block ${itemNameClass}`} title={itemName}>{itemName}</span>
                                                                                <button onClick={(e) => { e.stopPropagation(); handleCopy(itemName, e); }} className="opacity-0 group-hover/name:opacity-100 p-0.5 hover:text-primary transition-all text-primary/30 flex shrink-0"><span className="material-symbols-outlined text-[14px]">content_copy</span></button>
                                                                            </div>
                                                                            {itemSku && (
                                                                                <div className="flex items-center gap-1.5 group/sku mt-0.5">
                                                                                    <span className={`truncate font-black text-[13px] block ${skuToneClass}`} title={itemSku}>{itemSku}</span>
                                                                                    <button onClick={(e) => { e.stopPropagation(); handleCopy(itemSku, e); }} className="opacity-0 group-hover/sku:opacity-100 p-0.5 hover:text-primary transition-all text-primary/30 flex shrink-0"><span className="material-symbols-outlined text-[14px]">content_copy</span></button>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                        {hasMany && (
                                                            <button
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    productPopupAnchorRef.current = e.currentTarget;
                                                                    setProductPopupOrderId(o.id);
                                                                }}
                                                                className="absolute right-1 bottom-1 w-7 h-7 bg-primary text-white rounded-sm flex items-center justify-center hover:bg-primary-700 transition-all shadow-md z-10 opacity-0 group-hover/item_cell:opacity-100"
                                                                title="Xem đầy đủ danh sách"
                                                            >
                                                                <span className="material-symbols-outlined text-[18px]">visibility</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'total_price') {
                                            const formattedPrice = new Intl.NumberFormat('vi-VN').format(Math.floor(o.total_price));
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 font-black text-brick group/price relative">
                                                    <div className="flex items-center justify-between">
                                                        <span>{formattedPrice}₫</span>
                                                        <button onClick={(e) => { e.stopPropagation(); handleCopy(formattedPrice.replace(/\./g, ''), e); }} className={`opacity-0 group-hover/price:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === formattedPrice.replace(/\./g, '') ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                            <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                        </button>
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'cost_total') {
                                            const costTotal = getOrderCostTotalValue(o);
                                            const costTotalCopyValue = String(Math.round(costTotal));
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 font-black text-sky-700 group/cost_total relative">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="truncate">{formatMoney(costTotal)}</span>
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleCopy(costTotalCopyValue, e);
                                                            }}
                                                            className={`opacity-0 group-hover/cost_total:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === costTotalCopyValue ? 'text-green-500 opacity-100' : 'text-primary/20'}`}
                                                        >
                                                            <span className="material-symbols-outlined text-[14px]">{copiedText === costTotalCopyValue ? 'check' : 'content_copy'}</span>
                                                        </button>
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'shipping_fee') {
                                            const shippingFee = resolveOrderInternalShippingFee(o);
                                            const shippingFeeCopyValue = String(Math.round(shippingFee));
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 font-black text-stone-600 group/shipping_fee relative">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="truncate">{formatMoney(shippingFee)}</span>
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleCopy(shippingFeeCopyValue, e);
                                                            }}
                                                            className={`opacity-0 group-hover/shipping_fee:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === shippingFeeCopyValue ? 'text-green-500 opacity-100' : 'text-primary/20'}`}
                                                        >
                                                            <span className="material-symbols-outlined text-[14px]">{copiedText === shippingFeeCopyValue ? 'check' : 'content_copy'}</span>
                                                        </button>
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'inventory_slips') {
                                            const isDraftRow = isDraftOrder(o.order_kind);
                                            if (isDraftRow) {
                                                return (
                                                    <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20">
                                                        <span className="inline-flex items-center gap-1 rounded-sm border border-primary/10 bg-primary/[0.03] px-2 py-1 text-[11px] font-black text-primary/45">
                                                            <span className="material-symbols-outlined text-[13px]">inventory_2</span>
                                                            Không dùng phiếu kho
                                                        </span>
                                                    </td>
                                                );
                                            }

                                            const summary = o.inventory_slip_summary || {
                                                label: 'Chưa tạo phiếu',
                                                tone: 'slate',
                                                required_quantity: 0,
                                                exported_quantity: 0,
                                                return_slip_count: 0,
                                                damaged_slip_count: 0,
                                                export_slip_count: 0,
                                                quick_summary: 'Chưa có dữ liệu phiếu kho.',
                                            };

                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20">
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setInventorySlipOrderId(o.id);
                                                        }}
                                                        title={summary.quick_summary || 'Xem chi tiết phiếu kho'}
                                                        className="group/slip flex w-full flex-col items-start gap-1 rounded-sm border border-primary/10 bg-[#fbfcfe] px-3 py-2 text-left transition hover:border-primary/25 hover:bg-white"
                                                    >
                                                        <span className={`inline-flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] font-black ${inventorySlipToneClasses[summary.tone] || inventorySlipToneClasses.slate}`}>
                                                            <span className="material-symbols-outlined text-[14px]">
                                                                {summary.state === 'fulfilled' ? 'verified' : summary.state === 'partial' ? 'rule' : 'inventory_2'}
                                                            </span>
                                                            {summary.label}
                                                        </span>
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <span className="text-[11px] font-black text-primary/65">
                                                                {formatNumber(summary.exported_quantity || 0)}/{formatNumber(summary.required_quantity || 0)}
                                                            </span>
                                                            {(summary.export_slip_count || 0) > 0 && <span className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] font-black ${inventorySlipChipClasses.export}`}>PX {formatNumber(summary.export_slip_count)}</span>}
                                                            {(summary.return_slip_count || 0) > 0 && <span className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] font-black ${inventorySlipChipClasses.return}`}>Hoàn {formatNumber(summary.return_slip_count)}</span>}
                                                            {(summary.damaged_slip_count || 0) > 0 && <span className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] font-black ${inventorySlipChipClasses.damaged}`}>Hỏng {formatNumber(summary.damaged_slip_count)}</span>}
                                                        </div>
                                                    </button>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'status') {
                                            const isDraftRow = isDraftOrder(o.order_kind);
                                            const statusName = isDraftRow ? 'Đơn nháp' : (statusMap.get(String(o.status))?.name || o.status);
                                            const statusDisplayLines = getStatusDisplayLines(statusName);
                                            const printCountLabel = formatPrintCountLabel(o.print_count);
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-left group/status relative">
                                                    <div className="flex flex-col items-start gap-1">
                                                        <div className="flex items-center justify-start gap-1">
                                                            {!isTrashView && !isDraftRow ? (
                                                                <AdminStatusBadge
                                                                    as="button"
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        statusMenuAnchorRef.current = e.currentTarget;
                                                                        setStatusMenuOrderId(o.id);
                                                                    }}
                                                                    data-status-edit-btn
                                                                    color={statusMap.get(String(o.status))?.color}
                                                                    lines={statusDisplayLines}
                                                                    icon="expand_more"
                                                                    className="group/status-btn text-[11px] font-black shadow-sm transition-all hover:scale-105 active:scale-95"
                                                                    iconClassName="text-[16px] leading-none transition-opacity group-hover/status-btn:opacity-100"
                                                                >
                                                                </AdminStatusBadge>
                                                            ) : (
                                                                <AdminStatusBadge
                                                                    color={isDraftRow ? DRAFT_ORDER_STATUS_COLOR : statusMap.get(String(o.status))?.color}
                                                                    lines={statusDisplayLines}
                                                                    className="text-[11px] font-black shadow-sm"
                                                                />
                                                            )}
                                                            <button onClick={(e) => { e.stopPropagation(); handleCopy(statusName, e); }} className={`opacity-0 group-hover/status:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === statusName ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                                <span className="material-symbols-outlined text-[13px]">content_copy</span>
                                                            </button>
                                                        </div>
                                                        {printCountLabel && (
                                                            <span className="text-[11px] font-semibold text-primary/55 whitespace-nowrap">
                                                                {printCountLabel}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'shipping_carrier_name') {
                                            if (isDraftOrder(o.order_kind)) {
                                                return <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary/30 font-bold">-</td>;
                                            }
                                            const issueMessage = o.shipping_issue_message || o.active_shipment?.problem_message;
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary font-bold">
                                                    <div className="flex flex-col gap-1">
                                                        <span className="truncate">{o.shipping_carrier_name || o.active_shipment?.carrier_name || '-'}</span>
                                                        {issueMessage && (
                                                            <span className="inline-flex items-center gap-1 text-[11px] text-brick font-black truncate">
                                                                <span className="material-symbols-outlined text-[14px]">error</span>
                                                                {issueMessage}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'shipping_tracking_code') {
                                            if (isDraftOrder(o.order_kind)) {
                                                return <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary/30 font-mono font-bold">-</td>;
                                            }
                                            const trackingCode = o.shipping_tracking_code || o.active_shipment?.carrier_tracking_code || '-';
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 font-mono text-primary font-bold group/tracking">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="truncate" title={trackingCode !== '-' ? trackingCode : undefined}>{trackingCode}</span>
                                                        {trackingCode !== '-' && (
                                                            <button onClick={(e) => { e.stopPropagation(); handleCopy(trackingCode, e); }} className={`opacity-0 group-hover/tracking:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === trackingCode ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                                <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'shipping_dispatched_at') {
                                            if (isDraftOrder(o.order_kind)) {
                                                return <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary/30 font-bold">-</td>;
                                            }
                                            const dispatchedAt = o.shipping_dispatched_at || o.active_shipment?.shipped_at || null;
                                            const dispatchedAtDisplay = formatDateTimeParts(dispatchedAt);
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary font-bold">
                                                    <div className="flex min-w-0 flex-col leading-[1.15]">
                                                        <span className="whitespace-nowrap">{dispatchedAtDisplay.date}</span>
                                                        {dispatchedAtDisplay.time && <span className="whitespace-nowrap">{dispatchedAtDisplay.time}</span>}
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.isAttribute) {
                                            const attrVal = (o.attribute_values?.find(av => av.attribute_id === c.attrId)?.value || '-');
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 truncate text-primary font-black group/attr relative">
                                                    <div className="flex items-center justify-between">
                                                        <span className="truncate">{attrVal}</span>
                                                        {attrVal !== '-' && <button onClick={(e) => { e.stopPropagation(); handleCopy(attrVal, e); }} className={`opacity-0 group-hover/attr:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === attrVal ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                            <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                        </button>}
                                                    </div>
                                                </td>
                                            );
                                        }
                                        if (c.id === 'created_at') {
                    const dateDisplay = formatDateTimeParts(getOrderDisplayTimestamp(o));
                                            return (
                                                <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 text-primary font-black italic group/date relative">
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div className="flex min-w-0 flex-col leading-[1.15]">
                                                            <span className="whitespace-nowrap">{dateDisplay.date}</span>
                                                            {dateDisplay.time && <span className="whitespace-nowrap">{dateDisplay.time}</span>}
                                                        </div>
                                                        <button onClick={(e) => { e.stopPropagation(); handleCopy(dateDisplay.text, e); }} className={`mt-0.5 opacity-0 group-hover/date:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === dateDisplay.text ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                            <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                        </button>
                                                    </div>
                                                </td>
                                            );
                                        }
                                        const cellVal = o[c.id] || '-';
                                        return (
                                            <td key={c.id} style={cs} className="px-3 py-2 border border-primary/20 truncate text-primary font-black italic group/gen relative">
                                                <div className="flex items-center justify-between">
                                                    <span className="truncate">{cellVal}</span>
                                                    {cellVal !== '-' && <button onClick={(e) => { e.stopPropagation(); handleCopy(cellVal, e); }} className={`opacity-0 group-hover/gen:opacity-100 p-0.5 hover:text-primary transition-all ${copiedText === cellVal ? 'text-green-500 opacity-100' : 'text-primary/20'}`}>
                                                        <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                                    </button>}
                                                </div>
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                            })
                        )}
                    </tbody>
                </table>
                {loading && <div className="absolute inset-0 bg-white/40 flex items-center justify-center z-50"><div className="w-8 h-8 border-4 border-gold/10 border-t-gold rounded-full animate-refresh-spin"></div></div>}
            </div>

            <div className="mt-4 flex-none border-t border-primary/10 pt-3">
                <div className="overflow-x-auto pb-1">
                    <div className="flex min-w-max items-center gap-3 text-[12px] font-bold text-primary/45 lg:text-[13px]">
                        <span className="shrink-0">Hiển thị {orders.length} / {pagination.total}</span>
                        <div className="flex shrink-0 items-center gap-2">
                            <span>Số dòng:</span>
                            <select value={pagination.per_page} onChange={(e) => fetchOrders(1, filters, parseInt(e.target.value, 10))} className="rounded-full border border-primary/10 bg-white px-2.5 py-1 text-[12px] font-black text-primary outline-none transition-all hover:border-primary/25">
                                {[20, 50, 100].map(v => <option key={v} value={v}>{v}</option>)}
                            </select>
                        </div>
                        <div className="h-4 w-px shrink-0 bg-primary/10" aria-hidden="true" />
                        {displayedOrderSummaryItems.map((item) => {
                            return (
                                <div key={item.key} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary/10 bg-white px-2.5 py-1">
                                    <span className="text-primary/45">{ORDER_SUMMARY_COMPACT_LABELS[item.key] || item.label}:</span>
                                    <span className={`font-black ${item.className}`}>{item.value}</span>
                                </div>
                            );
                        })}
                        <div className="ml-1 shrink-0">
                            <Pagination pagination={pagination} onPageChange={(page) => fetchOrders(page)} />
                        </div>
                    </div>
                </div>
            </div>

            {selectedIds.length > 0 && (
                <div className="fixed inset-x-0 bottom-0 z-[90] border-t border-primary/10 bg-white/95 px-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] pt-3 shadow-[0_-18px_40px_-28px_rgba(15,23,42,0.45)] backdrop-blur lg:hidden">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-primary/40">Đang chọn</div>
                            <div className="mt-1 text-[16px] font-black text-primary">{selectedIds.length} {selectedLabel}</div>
                        </div>
                        <button
                            type="button"
                            onClick={handleClearSelectedOrders}
                            className="inline-flex h-10 items-center justify-center gap-2 rounded-[16px] border border-primary/10 bg-white px-4 text-[11px] font-black uppercase tracking-[0.12em] text-primary transition-all hover:border-primary/25 hover:bg-primary/[0.03]"
                        >
                            <span className="material-symbols-outlined text-[16px]">close</span>
                            Bỏ chọn
                        </button>
                    </div>

                    {!isTrashView && (
                        <button
                            type="button"
                            onClick={openWarehousePickingReplacementModal}
                            disabled={selectedIds.length === 0 || warehousePickingReplacementLoading || warehousePickingReplacementSaving}
                            className={`mt-3 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[16px] border text-[11px] font-black uppercase tracking-[0.1em] transition-all ${
                                selectedIds.length > 0 && !warehousePickingReplacementLoading && !warehousePickingReplacementSaving
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 shadow-sm active:scale-[0.99]'
                                    : 'border-primary/10 bg-white text-primary/30'
                            }`}
                        >
                            <span className={`material-symbols-outlined text-[18px] ${warehousePickingReplacementLoading ? 'animate-refresh-spin' : ''}`}>
                                {warehousePickingReplacementLoading ? 'progress_activity' : 'inventory_2'}
                            </span>
                            Đổi khi nhặt hàng
                            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] text-emerald-700">
                                {selectedIds.length} đơn
                            </span>
                        </button>
                    )}
                </div>
            )}
                </>
            )}

            {bulkAttributeOpen ? (
                <BulkOrderAttributesModal
                    open={bulkAttributeOpen}
                    attributes={allAttributes}
                    selectedCount={selectedIds.length}
                    submitting={bulkAttributeSubmitting}
                    onClose={() => {
                        if (!bulkAttributeSubmitting) setBulkAttributeOpen(false);
                    }}
                    onSubmit={handleBulkAttributeUpdate}
                />
            ) : null}

            <PrintCompletionConfirmModal
                open={printConfirmState.open}
                orderCount={printConfirmState.printableCount}
                confirming={printConfirmState.submitting}
                onCancel={closePrintConfirmation}
                onConfirm={handleConfirmPrinted}
            />
            <OrderPrintTemplateModal
                open={printTemplateState.open}
                orderCount={printTemplateState.ids.length || selectedIds.length}
                loading={printingOrders}
                onClose={closePrintTemplateModal}
                onSelect={handleBulkPrintWithTemplate}
            />
            <OrderPrintHistoryModal
                open={printHistoryOpen}
                onClose={() => setPrintHistoryOpen(false)}
                onReprint={handleHistoryReprint}
                onViewOrders={handleViewHistoryOrders}
            />

            <StatusDropdownPortal
                order={activeStatusMenuOrder}
                orderStatuses={orderStatuses}
                onUpdate={handleQuickStatusUpdate}
                anchorRef={statusMenuAnchorRef}
                visible={!!statusMenuOrderId}
                onClose={() => setStatusMenuOrderId(null)}
                statusMenuRef={statusMenuRef}
            />
            <OrderProductsPortal items={activeProductPopupOrder?.items || []} copiedText={copiedText} onCopy={handleCopy} anchorRef={productPopupAnchorRef} visible={!!productPopupOrderId} onClose={() => setProductPopupOrderId(null)} />
            <ImportCostRefreshProductModal
                open={importCostRefreshModal.open}
                submitting={importCostRefreshModal.submitting}
                scope={importCostRefreshModal.scope}
                dateFrom={importCostRefreshModal.date_from}
                dateTo={importCostRefreshModal.date_to}
                productScope={importCostRefreshModal.product_scope}
                selectedProducts={importCostRefreshModal.selected_products}
                onScopeChange={handleImportCostRefreshScopeChange}
                onDateChange={handleImportCostRefreshDateChange}
                onProductScopeChange={handleImportCostRefreshProductScopeChange}
                onSelectedProductsChange={handleImportCostRefreshSelectedProductsChange}
                onClose={closeImportCostRefreshModal}
                onSubmit={handleRefreshImportCosts}
            />
            <ShippingDispatchModal
                open={dispatchModalOpen}
                carriers={connectedCarriers}
                warehouses={dispatchWarehouses}
                carrierCode={selectedCarrierCode}
                onCarrierChange={handleDispatchCarrierChange}
                warehouseId={selectedWarehouseId}
                onWarehouseChange={setSelectedWarehouseId}
                preview={dispatchPreview}
                loadingPreview={dispatchPreviewLoading}
                submitting={dispatchSubmitting}
                onClose={closeDispatchModal}
                onSubmit={handleDispatchOrders}
            />
            <QuickShipmentModal
                open={quickDispatchModalOpen}
                rows={quickDispatchEditableRows}
                blockedOrders={quickDispatchBlockedOrders}
                carrierOptions={manualCarrierOptions}
                submitting={quickDispatchSubmitting}
                onFieldChange={handleQuickDispatchFieldChange}
                onClose={closeQuickDispatchModal}
                onSubmit={handleQuickDispatchOrders}
            />
            <WarehousePickingReplacementModal
                open={warehousePickingReplacementOpen}
                orders={warehousePickingReplacementOrders}
                rows={warehousePickingReplacementRows}
                attributes={allAttributes}
                loading={warehousePickingReplacementLoading}
                saving={warehousePickingReplacementSaving}
                searchTerm={warehousePickingReplacementSearch}
                onSearchTermChange={setWarehousePickingReplacementSearch}
                onSelectCandidate={handleWarehousePickingReplacementSelect}
                onClose={closeWarehousePickingReplacementModal}
                onSubmit={handleSubmitWarehousePickingReplacements}
                onSubmitCategoryGroup={handleSubmitWarehousePickingCategoryGroupReplacements}
                categoryGroupUndoRows={warehousePickingCategoryGroupUndo.rows}
                onRestoreCategoryGroupRow={handleRestoreOneWarehousePickingCategoryGroupRow}
                onRestoreAllCategoryGroupRows={handleRestoreAllWarehousePickingCategoryGroupRows}
            />
            <WarehousePickingReplacementDeclarationPrompt
                open={warehousePickingDeclarationPrompt.open}
                source={warehousePickingDeclarationPrompt.source}
                candidate={warehousePickingDeclarationPrompt.candidate}
                pairs={warehousePickingDeclarationPrompt.pairs}
                submitting={warehousePickingDeclarationPrompt.submitting}
                onConfirm={handleConfirmWarehousePickingDeclaration}
                onDismiss={dismissWarehousePickingDeclarationPrompt}
            />
            <WarehousePickingReplacementLeavePrompt
                open={warehousePickingLeavePromptOpen}
                changedCount={warehousePickingChangedCount}
                saving={warehousePickingReplacementSaving}
                onSave={handleWarehousePickingLeaveSave}
                onDiscard={handleWarehousePickingLeaveDiscard}
                onStay={handleWarehousePickingLeaveStay}
            />
            <OrderInventorySlipDrawer
                open={!!inventorySlipOrderId}
                orderId={inventorySlipOrderId}
                refreshKey={inventorySlipRefreshKey}
                onClose={() => setInventorySlipOrderId(null)}
                onUpdated={() => fetchOrders(pagination.current_page || 1)}
                onNotify={setNotification}
                onOpenBatchReturn={openBatchReturnEditModal}
            />
            <BatchReturnSlipModal
                open={batchReturnModal.open}
                mode={batchReturnModal.mode}
                documentId={batchReturnModal.documentId}
                orderIds={batchReturnModal.orderIds}
                onClose={closeBatchReturnModal}
                onSaved={handleBatchReturnSaved}
                onNotify={setNotification}
            />
            <ViettelPostTrackingImportModal 
                isOpen={vtpTrackingImportOpen} 
                onClose={() => setVtpTrackingImportOpen(false)}
                onRefresh={() => fetchOrders()}
            />
        </div>
    );
};

export default OrderList;
