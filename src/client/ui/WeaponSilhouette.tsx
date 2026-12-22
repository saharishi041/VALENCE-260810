import React from 'react';
import { WEAPONS } from '../../../shared/constants/weapons.ts';
import type { WeaponId } from '../../../shared/types/game.ts';

interface WeaponSilhouetteProps {
  weaponId: WeaponId | 'ability' | 'core';
  facing?: 'left' | 'right';
  className?: string;
}

export const WeaponSilhouette: React.FC<WeaponSilhouetteProps> = ({
  weaponId,
  facing = 'right',
  className = 'w-12 h-5',
}) => {
  if (weaponId === 'ability') {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <path d="M13 2L4 14h6l-1 8 11-12h-6l-1-8z" />
      </svg>
    );
  }
  if (weaponId === 'core') {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2l7 4v6c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6l7-4z" />
      </svg>
    );
  }

  const category = WEAPONS[weaponId]?.category ?? 'rifle';
  const flipClass = facing === 'left' && category !== 'melee' ? '-scale-x-100' : '';

  if (category === 'pistol') {
    return (
      <svg className={`${className} ${flipClass}`} viewBox="0 0 48 34" fill="currentColor">
        <path d="M9 7.5h28.5v4.8h-2.2v2.4h-8.5l-.8 3.6h-4.8l-2.6 10.5H11l3-13.2H9V7.5zm12.8 6.8v2.4h2.8v-2.4h-2.8z" />
      </svg>
    );
  }

  if (category === 'melee') {
    return (
      <svg className={className} viewBox="0 0 72 30" fill="currentColor">
        <path d="M7 22.5l9.5-4.5 2.5 3.2-10 4.8L7 22.5zm12-6l4.2-2 2.4 3.4-4.2 2-2.4-3.4zm6.4-3L64 4.5c-4.5 7.2-16 12.6-35.5 13l-3.1-4z" />
      </svg>
    );
  }

  if (category === 'sniper') {
    return (
      <svg className={`${className} ${flipClass}`} viewBox="0 0 98 30" fill="currentColor">
        <path d="M4 13.5l14-2.5h15l1-3h15l1 3h42v2.4H62l-1 1.8h-9l-1 5.5h-5l-1-4.8h-4v3.5h-7v-3.5H18l-11 4.5-3-1.5v-5.4zm29-7h16v2.2H33V6.5z" />
      </svg>
    );
  }

  if (category === 'shotgun') {
    return (
      <svg className={`${className} ${flipClass}`} viewBox="0 0 90 30" fill="currentColor">
        <path d="M4 14.5l16-3.5h16l1-1.5h44v2.6H55v2h18v2.2H43l-2 2.5h-6l-2 6h-6l2-6.5H18l-11 4-3-1.7v-6.1z" />
      </svg>
    );
  }

  if (category === 'smg') {
    return (
      <svg className={`${className} ${flipClass}`} viewBox="0 0 74 30" fill="currentColor">
        <path d="M6 12h12v-2h22v2h19v2.2H44v1.8h-6l-1.5 9.5h-4.6l1.3-9.5H28l-2 7h-5l2-7H11l-5 4v-8z" />
      </svg>
    );
  }

  // Detailed Vanguard/AK Tactical Rifle Silhouette matching reference
  return (
    <svg className={`${className} ${flipClass}`} viewBox="0 0 96 32" fill="currentColor">
      <path d="M4 14.2L20 11h8.5V9.5h19V11h17l1.8-2.6h2.2V11h15.5v1.3h8v1.6h-8v1.2H68.5v1.9H54.2l-2.4 2 3.2 9.4-4.8 1.2-3.4-9.5H40l-2.4 8.2h-5l2.1-8.2H20.5L7 22.8l-3-1.5v-7.1zm35.5 2.4v2h3.2v-2h-3.2z" />
    </svg>
  );
};
