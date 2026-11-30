import { classifyRegisteredAsset } from '../../../packages/shared/src/utils/asset-classification';
import { AssetClass, AssetType } from '../../../packages/shared/src/enums';

// FR-9: PPE at or above PHP 50,000 per unit, SEP below it, IES for consumables.
describe('[critical] asset classification (FR-9)', () => {
  it('classifies 49,999.99 as SEP', () => {
    expect(classifyRegisteredAsset(AssetType.ICT, 49999.99)).toBe(
      AssetClass.SEP,
    );
  });

  it('classifies exactly 50,000 as PPE', () => {
    expect(classifyRegisteredAsset(AssetType.ICT, 50000)).toBe(AssetClass.PPE);
  });

  it('classifies 50,000.01 as PPE', () => {
    expect(classifyRegisteredAsset(AssetType.FIXED, 50000.01)).toBe(
      AssetClass.PPE,
    );
  });

  it('classifies a fixed asset below the threshold as SEP', () => {
    expect(classifyRegisteredAsset(AssetType.FIXED, 12000)).toBe(
      AssetClass.SEP,
    );
  });

  it('classifies supplies as IES whatever the cost, even with no cost', () => {
    expect(classifyRegisteredAsset(AssetType.SUPPLIES, 900000)).toBe(
      AssetClass.IES,
    );
    expect(classifyRegisteredAsset(AssetType.SUPPLIES)).toBe(AssetClass.IES);
  });

  it.each([undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses to classify an ICT asset with unusable cost %p',
    (cost) => {
      expect(classifyRegisteredAsset(AssetType.ICT, cost)).toBeUndefined();
    },
  );

  it('returns undefined for an unknown asset type', () => {
    expect(classifyRegisteredAsset('vehicle-ish', 100000)).toBeUndefined();
  });
});
