import SwiftUI
import SwiftData

/// Main entry point for the Stock Portfolio Tracking App
/// Configures SwiftData persistence and dependency injection
@main
struct PortfolioTrackerApp: App {
    /// Dependency injection container for all services
    private let container = DIContainer.shared
    
    var body: some Scene {
        WindowGroup {
            ContentView()
                .modelContainer(swiftDataContainer)
                .environment(\.diContainer, container)
        }
    }
    
    /// SwiftData model container configuration
    private var swiftDataContainer: ModelContainer {
        do {
            let container = try ModelContainer(for: 
                PortfolioAsset.self,
                Transaction.self,
                PortfolioSnapshot.self,
                PriceSnapshot.self,
                UserTag.self,
                AppSettings.self
            )
            return container
        } catch {
            fatalError("Failed to create SwiftData container: \(error)")
        }
    }
}