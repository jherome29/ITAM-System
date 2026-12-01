import 'reflect-metadata';
import { AssetsController } from './assets.controller';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { UserRole } from '../../../packages/shared/src/enums';

// CICC asked (2026-12-01) that requesters stop seeing what is in stock. The
// catalogue is now the custodian's alone (RolesGuard treats the legacy
// it_personnel / property_custodian values as the same custodian role).
describe('AssetsController - the stock catalogue', () => {
  const prototype = AssetsController.prototype as unknown as Record<
    string,
    () => unknown
  >;
  const rolesOf = (name: string) =>
    Reflect.getMetadata(ROLES_KEY, prototype[name]) as UserRole[];

  it.each(['findCatalogue', 'findCatalogueItems'])(
    '%s is for the Asset Custodian only',
    (method) => {
      expect(rolesOf(method)).toEqual([UserRole.ASSET_CUSTODIAN]);
    },
  );
});
