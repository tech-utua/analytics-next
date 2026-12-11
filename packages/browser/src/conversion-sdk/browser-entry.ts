import { captureOcFromLocation } from '../plugins/conversion-collector/lib/oc-capture'
import { bootstrapConversionAnalyticsFromWindow } from './bootstrap'

// Tira o `oc` do OneControl da URL antes de qualquer await do bootstrap.
captureOcFromLocation()

void bootstrapConversionAnalyticsFromWindow()
