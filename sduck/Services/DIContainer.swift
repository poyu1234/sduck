import Foundation
import SwiftUI
import Combine

/// Dependency Injection Container for managing service instances
/// Supports both singleton and transient object lifetimes
final class DIContainer: ObservableObject {
    let objectWillChange = Combine.ObservableObjectPublisher()

    // MARK: - Services
    
    lazy var marketDataService: MarketDataServiceProtocol = resolve()
    lazy var portfolioService: PortfolioServiceProtocol = resolve()
    lazy var transactionService: TransactionServiceProtocol = resolve()
    lazy var analyticsService: AnalyticsServiceProtocol = resolve()

    /// Shared singleton instance
    static let shared = DIContainer()
    
    /// Private storage for registered services
    private var services: [String: Any] = [:]
    private var factories: [String: () -> Any] = [:]
    
    private init() {
        registerServices()
    }
    
    /// Register a singleton service instance
    func register<T>(_ service: T, for type: T.Type) {
        let key = String(describing: type)
        services[key] = service
    }
    
    /// Register a factory for transient service creation
    func register<T>(factory: @escaping () -> T, for type: T.Type) {
        let key = String(describing: type)
        factories[key] = factory
    }
    
    /// Resolve a service instance
    func resolve<T>() -> T {
        let key = String(describing: T.self)
        
        // Check for existing singleton instance
        if let service = services[key] as? T {
            return service
        }
        
        // Create new instance from factory
        if let factory = factories[key] {
            if let service = factory() as? T {
                return service
            }
        }
        
        fatalError("Service \(key) is not registered")
    }
    
    /// Register all application services
    private func registerServices() {
        // Market Data Services
        register(MockMarketDataService(), for: MarketDataServiceProtocol.self)
        
        // Portfolio Services  
        register(MockPortfolioService(), for: PortfolioServiceProtocol.self)
        
        // Transaction Services
        register(MockTransactionService(), for: TransactionServiceProtocol.self)

        // Analytics Services
        register(MockAnalyticsService(), for: AnalyticsServiceProtocol.self)
    }
}

/// SwiftUI Environment key for dependency injection
private struct DIContainerKey: EnvironmentKey {
    static let defaultValue = DIContainer.shared
}

extension EnvironmentValues {
    var diContainer: DIContainer {
        get { self[DIContainerKey.self] }
        set { self[DIContainerKey.self] = newValue }
    }
}
