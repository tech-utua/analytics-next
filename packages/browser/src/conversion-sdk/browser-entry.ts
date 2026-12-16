import { captureCpFromLocation } from '../plugins/conversion-collector/lib/cp-arrival'
import { captureOcFromLocation } from '../plugins/conversion-collector/lib/oc-capture'
import { bootstrapConversionAnalyticsFromWindow } from './bootstrap'

// Tira o `oc` do OneControl e o `_cp` do quiz da URL antes de qualquer await
// do bootstrap.
captureOcFromLocation()
captureCpFromLocation()

void bootstrapConversionAnalyticsFromWindow()
