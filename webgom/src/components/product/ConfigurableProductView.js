'use client';

import { useEffect, useRef, useState } from 'react';
import styles from '../../app/product/[slug]/product.module.css';
import ProductGallery from './common/ProductGallery';
import SpecificationList from './common/SpecificationList';
import ActionLinks from './common/ActionLinks';
import QuantitySelector from './common/QuantitySelector';
import BuyButtons from './common/BuyButtons';
import TrustBadges from './common/TrustBadges';
import ProductRatingSummary from './ProductRatingSummary';

import Breadcrumb from './common/Breadcrumb';

function VariantActionPopover({ variantLabel, onAddToCart, onBuyNow, className = '', panelRef = null }) {
  if (!variantLabel) {
    return null;
  }

  return (
    <div
      ref={panelRef}
      className={`${styles.bundleActionPopover} ${styles.variantActionPopover} ${className}`.trim()}
    >
      <div className={styles.bundleActionContent}>
        <p className={styles.bundleActionEyebrow}>Chọn phân loại</p>
        <h3 className={styles.bundleActionTitle}>{variantLabel}</h3>
        <div className={styles.bundleActionGrid}>
          <button type="button" onClick={onAddToCart} className={styles.bundleActionPrimary} data-commerce-action="true">
            <span className="material-symbols-outlined">add_shopping_cart</span>
            Thêm vào giỏ
          </button>
          <button type="button" onClick={onBuyNow} className={styles.bundleActionSecondary} data-commerce-action="true">
            <span className="material-symbols-outlined">shopping_bag</span>
            Mua ngay
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ConfigurableProductView({
  product,
  currentProduct,
  displayPrice,
  formatPrice,
  hasStructuredVariantAttributes,
  selectedOptions,
  handleOptionSelect,
  handleVariantSelect,
  getImageUrl,
  images,
  primaryDisplayImage,
  videoUrl,
  videoUrls,
  activeIndex,
  setActiveIndex,
  quantity,
  setQuantity,
  handleAddToCart,
  handleBuyNow,
  variantSelectionNotice,
  missingVariantAttributeCodes = [],
  additionalInfo
}) {
  const [variantActionId, setVariantActionId] = useState(null);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const pendingStructuredOpenRef = useRef(false);
  const variantActionPanelRef = useRef(null);
  const isConcreteVariant = currentProduct?.id && currentProduct.id !== product?.id;

  const getFallbackVariantLabel = (variant) => {
    const variantName = String(variant?.name || '').trim();
    const baseName = String(product?.name || '').trim();

    if (variantName && baseName && variantName.toLowerCase().startsWith(baseName.toLowerCase())) {
      const suffix = variantName.slice(baseName.length).replace(/^[-–—:\s]+/, '').trim();
      if (suffix) {
        return suffix;
      }
    }

    return variant?.sku || `Biến thể #${variant?.id || ''}`.trim();
  };

  const getVariantDisplayName = (variant) => {
    const variantName = String(
      variant?.name
      ?? variant?.display_name
      ?? variant?.full_name
      ?? variant?.variant_name
      ?? ''
    ).trim();

    if (variantName) {
      return variantName;
    }

    const parentName = String(product?.name || '').trim();
    if (parentName) {
      return parentName;
    }

    return getFallbackVariantLabel(variant);
  };

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(max-width: 640px)');
    const syncViewport = () => {
      setIsMobileViewport(mediaQuery.matches);
    };

    syncViewport();

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncViewport);

      return () => {
        mediaQuery.removeEventListener('change', syncViewport);
      };
    }

    mediaQuery.addListener(syncViewport);

    return () => {
      mediaQuery.removeListener(syncViewport);
    };
  }, []);

  useEffect(() => {
    if (!isMobileViewport) {
      setVariantActionId(null);
    }
  }, [isMobileViewport]);

  useEffect(() => {
    if (!variantActionId) {
      return undefined;
    }

    const handlePointerDown = (event) => {
      const wrapper = event.target.closest('[data-variant-action-wrapper="true"]');
      if (!wrapper || wrapper.dataset.variantId !== String(variantActionId)) {
        setVariantActionId(null);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setVariantActionId(null);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [variantActionId]);

  useEffect(() => {
    if (pendingStructuredOpenRef.current) {
      if (isMobileViewport && isConcreteVariant) {
        setVariantActionId(currentProduct.id);
      } else {
        setVariantActionId(null);
      }
      pendingStructuredOpenRef.current = false;
      return;
    }

    if (!isConcreteVariant || !isMobileViewport) {
      setVariantActionId(null);
    }
  }, [currentProduct?.id, isConcreteVariant, isMobileViewport]);

  useEffect(() => {
    if (!isMobileViewport || variantActionId !== currentProduct?.id || !variantActionPanelRef.current) {
      return undefined;
    }

    let frameId = 0;
    let timeoutId = 0;

    const revealVariantPanel = () => {
      const panel = variantActionPanelRef.current;
      if (!panel) {
        return;
      }

      try {
        panel.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
          inline: 'nearest',
        });
      } catch {
        panel.scrollIntoView(false);
      }
    };

    frameId = window.requestAnimationFrame(() => {
      timeoutId = window.setTimeout(revealVariantPanel, 60);
    });

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timeoutId);
    };
  }, [currentProduct?.id, isMobileViewport, variantActionId]);

  const handleOptionChoose = (attrCode, value) => {
    pendingStructuredOpenRef.current = true;
    handleOptionSelect(attrCode, value);
  };

  const handleFallbackVariantChoose = (variantId) => {
    pendingStructuredOpenRef.current = false;
    handleVariantSelect(variantId);
    setVariantActionId((currentId) => (
      isMobileViewport
        ? (currentId === variantId ? null : variantId)
        : null
    ));
  };

  const toggleStructuredVariantActions = () => {
    if (!isConcreteVariant || !isMobileViewport) {
      return;
    }

    setVariantActionId((currentId) => (currentId === currentProduct.id ? null : currentProduct.id));
  };

  const handleVariantPopupAddToCart = (event) => {
    handleAddToCart(event);
    setVariantActionId(null);
  };

  const handleVariantPopupBuyNow = (event) => {
    handleBuyNow(event);
    setVariantActionId(null);
  };

  return (
    <div className={styles.configurableView}>
      <Breadcrumb product={product} />
      <div className={styles.mainGrid}>
        <div id="image-video-section" className={styles.galleryColumn}>
          <div className={styles.configurableMediaShell}>
            <ProductGallery
              images={images}
              videoUrl={videoUrl}
              videoUrls={videoUrls}
              activeIndex={activeIndex}
              setActiveIndex={setActiveIndex}
              getImageUrl={getImageUrl}
              productName={currentProduct.name}
              primaryDisplayImage={primaryDisplayImage}
              showSingleThumbnail
            />
          </div>
        </div>

        <div className={styles.infoColumn}>
          <div className={styles.infoWrapper}>
            <div className={styles.titleSection}>
              <h1 className={styles.title}>{product.name}</h1>
              <ProductRatingSummary product={product} />
              {currentProduct?.sku ? (
                <p className={styles.configurableMobileSku}>
                  Mã sản phẩm: <span>{currentProduct.sku}</span>
                </p>
              ) : null}

              <div className={styles.meta}>
                <span className={styles.sku}>SKU: <span className={styles.skuValue}>{currentProduct.sku}</span></span>
                <span className={styles.statusDot} style={{ backgroundColor: '#10b981' }}></span>
                <span className={styles.statusText} style={{ color: '#059669' }}>
                  Sẵn sàng giao ngay
                </span>
              </div>
            </div>

            <div className={styles.priceContainer}>
              <div className={styles.currentPrice}>{formatPrice(displayPrice)}</div>
              <p className={styles.priceMeta}>Đã bao gồm VAT và phí bảo hiểm vận chuyển</p>
            </div>

            {/* Variants Selection */}
            {hasStructuredVariantAttributes ? (
              <div id="variants-selection" className={styles.variantsCard}>
                {variantSelectionNotice ? (
                  <div className={styles.variantSelectionNotice} role="status" aria-live="polite">
                    {variantSelectionNotice}
                  </div>
                ) : null}
                {product.super_attributes.map((attr) => {
                  // Filter options that are possible with current selections of OTHER attributes
                  const validOptions = (attr.options || []).filter(opt => {
                    return product.variations?.some(variant => {
                      // Check if this variant matches all OTHER selected options
                      const othersMatch = Object.entries(selectedOptions).every(([otherCode, otherValue]) => {
                        if (otherCode === attr.code) return true;
                        return variant.attribute_values?.some(av =>
                          (av.attribute?.code === otherCode || av.attribute_id === product.super_attributes.find(a => a.code === otherCode)?.id)
                          && av.value === otherValue
                        );
                      });

                      // Check if this variant matches the option being filtered
                      const thisMatches = variant.attribute_values?.some(av =>
                        (av.attribute?.code === attr.code || av.attribute_id === attr.id) && av.value === opt.value
                      );

                      return othersMatch && thisMatches;
                    });
                  });

                  // If no valid options for this attribute group, don't render it at all
                  if (validOptions.length === 0) return null;

                  const isMissing = missingVariantAttributeCodes.includes(attr.code);

                  return (
                    <div
                      key={attr.id}
                      className={`${styles.variantGroup} ${isMissing ? styles.variantGroupMissing : ''}`}
                      data-variant-attribute-code={attr.code}
                      aria-invalid={isMissing ? 'true' : undefined}
                    >
                      <h4 className={styles.variantLabel}>
                        {attr.name}
                      </h4>
                      <div className={styles.variantOptions}>
                        {validOptions.map((opt) => {
                          const isActive = selectedOptions[attr.code] === opt.value;
                          const isSwatch = attr.frontend_type === 'swatch' || opt.swatch_value;

                          if (isSwatch) {
                            return (
                              <div key={opt.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.25rem' }}>
                                <button
                                  type="button"
                                  onClick={() => handleOptionChoose(attr.code, opt.value)}
                                  className={`${styles.swatchBtn} ${isActive ? styles.swatchActive : ''}`}
                                  title={opt.value}
                                >
                                  <span
                                    className={styles.swatchColor}
                                    style={{ backgroundColor: opt.swatch_value || '#ccc' }}
                                  />
                                </button>
                                <span style={{ fontSize: '10px', fontWeight: isActive ? '700' : '500' }}>{opt.value}</span>
                              </div>
                            );
                          }

                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handleOptionChoose(attr.code, opt.value)}
                              className={`${styles.optionBtn} ${isActive ? styles.optionActive : ''}`}
                            >
                              {opt.value}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {isConcreteVariant ? (
                  <div
                    className={styles.variantActionRow}
                    data-variant-action-wrapper="true"
                    data-variant-id={currentProduct.id}
                  >
                    {!isMobileViewport ? (
                      <div
                        className={`${styles.configOptionBtn} ${styles.configOptionBtnActive} ${styles.variantActionSummaryDesktop}`}
                      >
                        <span className={styles.variantActionCopy}>
                          <span className={styles.variantActionName}>{getVariantDisplayName(currentProduct)}</span>
                          {currentProduct.sku ? (
                            <span className={styles.variantActionMeta}>{currentProduct.sku}</span>
                          ) : null}
                        </span>
                      </div>
                    ) : null}
                    {isMobileViewport && variantActionId === currentProduct.id ? (
                      <VariantActionPopover
                        panelRef={variantActionPanelRef}
                        className={styles.variantActionPanelMobile}
                        variantLabel={getVariantDisplayName(currentProduct)}
                        onAddToCart={handleVariantPopupAddToCart}
                        onBuyNow={handleVariantPopupBuyNow}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <div id="variants-selection" className={styles.variantsCard}>
                {variantSelectionNotice ? (
                  <div className={styles.variantSelectionNotice} role="status" aria-live="polite">
                    {variantSelectionNotice}
                  </div>
                ) : null}
                <div className={styles.variantGroup}>
                  <h4 className={styles.variantLabel}>Chọn phân loại</h4>
                  <div className={styles.variantList}>
                    {(product.variations || []).map((variant) => {
                      const isActive = currentProduct?.id === variant.id;
                      return (
                        <div
                          key={variant.id}
                          className={styles.variantCardWrap}
                          data-variant-action-wrapper="true"
                          data-variant-id={variant.id}
                        >
                          <button
                            type="button"
                            onClick={() => handleFallbackVariantChoose(variant.id)}
                            className={`${styles.variantCard} ${isActive ? styles.variantCardActive : ''}`}
                            aria-expanded={variantActionId === variant.id}
                          >
                            <div className={styles.variantCardCopy}>
                              <div className={styles.variantCardName}>{getVariantDisplayName(variant)}</div>
                              {variant.sku ? (
                                <div className={styles.variantCardMeta}>{variant.sku}</div>
                              ) : null}
                            </div>
                            <div className={styles.variantCardPrice}>{formatPrice(variant.current_price ?? variant.price)}</div>
                          </button>
                          {isMobileViewport && variantActionId === variant.id ? (
                            <VariantActionPopover
                              className={styles.variantActionPanelMobile}
                              variantLabel={getVariantDisplayName(variant)}
                              onAddToCart={handleVariantPopupAddToCart}
                              onBuyNow={handleVariantPopupBuyNow}
                            />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            <SpecificationList product={product} currentProduct={currentProduct} />
            <ActionLinks additionalInfo={additionalInfo} />

            <div className={styles.actionSectionMB}>
              <QuantitySelector
                quantity={quantity}
                setQuantity={setQuantity}
                statusText="Sẵn sàng giao ngay"
              />
              <BuyButtons
                onAddToCart={handleAddToCart}
                onBuyNow={handleBuyNow}
                addToCartLabel="Thêm vào giỏ"
                buyNowLabel="Mua ngay"
                disableUppercase
              />
            </div>

            <TrustBadges />
          </div>
        </div>
      </div>
    </div>
  );
}

