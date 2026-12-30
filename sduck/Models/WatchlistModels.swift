import Foundation
import SwiftData

@Model
final class WatchlistItem {
    var id: UUID = UUID()
    var tickerSymbol: String
    var assetName: String
    var market: Market
    var dateAdded: Date = Date()
    
    init(tickerSymbol: String, assetName: String, market: Market) {
        self.tickerSymbol = tickerSymbol
        self.assetName = assetName
        self.market = market
    }
}
